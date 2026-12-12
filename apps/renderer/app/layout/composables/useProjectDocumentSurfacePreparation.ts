import { onBrowserIdle } from '@linnya/renderer-ui';
import { computed, onScopeDispose, watch } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { useCreatableDocumentTypes, useRendererPluginEntriesSyncPending } from '@/app/plugins/composables';
import type { DocumentTypeContribution } from '@/app/plugins/types';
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
  const visibleTypes = computed(() => new Set(tree.flatProjectTree.map(node => node.type)));
  const navigation = useNavigationScope();
  const layout = useLayoutStore();
  const usedTypes = new Set<string>();
  let previousProject: string | null = null;
  let lastRecordedOpenKey: string | null = null;

  const preparationQueue = createDocumentSurfacePreparationQueue<PreparableDocumentTypeContribution>({
    maxConcurrency: DEFAULT_SURFACE_PREPARATION_CONCURRENCY,
    // 空闲回调没有超时；前台交互优先，真正打开文档也不依赖该回调执行。
    scheduleIdle: onBrowserIdle,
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
    loading: tree.loadingProjectId,
    loaded: tree.loadedProjectId,
    visible: visibleTypes.value,
    active: layout.state.activeDocument,
    types: enabled.value,
  }), ({ project, loading, loaded, visible, active, types }, previous) => {
    for (const type of previous?.types ?? []) {
      if (!types.includes(type)) type.setSurfaceRetention?.(false);
    }
    if (project !== previousProject) usedTypes.clear();
    previousProject = project;
    if (active && active.projectId === project) {
      usedTypes.add(active.type);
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
    // 新项目的根节点尚未返回时保留停放槽；两个都有画布的项目可以直接交接。
    if (project && loading === project && loaded !== project) return;
    for (const type of types) {
      type.setSurfaceRetention?.(Boolean(project) && (
        (loaded === project && visible.has(type.nodeType)) || usedTypes.has(type.activeDocumentType)
      ));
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
