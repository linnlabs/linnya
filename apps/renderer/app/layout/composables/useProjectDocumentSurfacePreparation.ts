import { onBrowserIdle } from '@linnya/renderer-ui';
import { computed, onScopeDispose, watch, watchEffect } from 'vue';
import { useDocumentTabsStore } from '@/app/document-tabs';
import { useNavigationScope } from '@/app/navigation';
import { useCreatableDocumentTypes, useRendererPluginEntriesSyncPending } from '@/app/plugins/composables';
import type { DocumentTypeContribution } from '@/app/plugins/types';
import { useHistoryLoader } from '@/domains/conversation/history/loader';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import {
  DEFAULT_SURFACE_PREPARATION_CONCURRENCY,
  createDocumentSurfacePreparationQueue,
  type SurfacePreparationTarget,
} from '../orchestration/documentSurfacePreparationQueue';
import { readPendingProjectFileNodeType } from '../orchestration/projectFileNavigationIntent';
import { useLayoutStore } from '../store/layoutStore';

type PreparableDocumentTypeContribution = DocumentTypeContribution & SurfacePreparationTarget;

function isPreparableDocumentType(
  type: DocumentTypeContribution,
): type is PreparableDocumentTypeContribution {
  return typeof type.prepareSurface === 'function';
}

/** 按已展开的项目树准备文档类型。只消费已有节点，不发起树读取或文档会话。 */
export function useProjectDocumentSurfacePreparation(): void {
  const tree = useWorkspaceTree();
  const enabled = useCreatableDocumentTypes();
  const syncPending = useRendererPluginEntriesSyncPending();
  // 首次注册完成前，内置文档已经可见，提前预热会和插件入口争用主线程。
  // 后续同步只按实际类型增删更新队列，不能反复取消已准备好的页面。
  const initialRegistrationSettled = computed<boolean>(settled => settled || !syncPending.value);
  const navigation = useNavigationScope();
  const documentTabs = useDocumentTabsStore();
  const layout = useLayoutStore();
  const historyLoader = useHistoryLoader();
  const visibleTypes = computed(() => {
    const project = navigation.currentProjectId;
    return new Set(project && tree.loadedProjectId === project ? tree.flatProjectTree.map(node => node.type) : []);
  });
  let lastRecordedOpenKey: string | null = null;

  const preparationQueue = createDocumentSurfacePreparationQueue<PreparableDocumentTypeContribution>({
    maxConcurrency: DEFAULT_SURFACE_PREPARATION_CONCURRENCY,
    // 历史请求等网络时浏览器也会判为空闲，此时启动模块加载会挤占响应处理。
    // 只撤销尚未执行的空闲回调，保留队列、在途准备和已点选文件的直达路径。
    scheduleIdle: callback => {
      const stop = watchEffect(onCleanup => {
        if (historyLoader.isLoading) return;
        onCleanup(onBrowserIdle(() => {
          stop();
          callback();
        }));
      });
      return stop;
    },
    runPrepare: async (type, signal) => {
      // 文档窗格本身也是异步模块，首个插件文档可与编辑器一同载入。
      await Promise.all([import('../document/DocumentPane.vue'), type.prepareSurface(signal)]);
    },
    onPrepareError: (type, error) => {
      console.warn('[document-surface] 准备编辑器失败', type.nodeType, error);
    },
  });

  watch(() => ({
    project: navigation.currentProjectId,
    tabs: documentTabs.stateFor(navigation.currentProjectId).tabs,
    visible: visibleTypes.value,
    active: layout.state.activeDocument,
    types: enabled.value,
  }), ({ project, tabs, visible, active, types }, previous) => {
    const changedProject = previous !== undefined && previous.project !== project;
    // 新旧项目可能有完全相同的文档类型，但旧队列的取消信号只属于旧项目。
    if (changedProject) preparationQueue.syncTargets([]);
    for (const type of previous?.types ?? []) {
      if (!types.includes(type)) type.setSurfaceRetention?.(false);
    }
    if (active && active.projectId === project) {
      const openKey = `${active.projectId}:${active.id}:${active.type}`;
      if (openKey !== lastRecordedOpenKey) {
        lastRecordedOpenKey = openKey;
        const matchedType = types.find(
          type => type.activeDocumentType === active.type && isPreparableDocumentType(type),
        );
        if (matchedType) {
          preparationQueue.recordDocumentOpen(matchedType);
        }
      }
    } else if (!active) {
      lastRecordedOpenKey = null;
    }
    // 折叠目录不会关闭标签，删除文档则会移除标签。只按当前仍存在的文档留存，
    // 否则本项目打开过一次的类型在最后一份文档删除后仍会占用 GPU。
    for (const type of types) {
      if (!type.setSurfaceRetention) continue;
      const retain = visible.has(type.nodeType) || tabs.some(tab => tab.type === type.activeDocumentType);
      if (changedProject && retain) type.setSurfaceRetention(false);
      type.setSurfaceRetention(retain);
    }
  }, { immediate: true, flush: 'post' });

  watch(
    () => !initialRegistrationSettled.value ? [] : enabled.value.filter(
      (type): type is PreparableDocumentTypeContribution => (
        isPreparableDocumentType(type) && visibleTypes.value.has(type.nodeType)
      ),
    ),
    (types) => {
      preparationQueue.syncTargets(types, readPendingProjectFileNodeType());
    },
    { immediate: true, flush: 'post' },
  );

  onScopeDispose(() => {
    preparationQueue.dispose();
    for (const type of enabled.value) type.setSurfaceRetention?.(false);
  });
}
