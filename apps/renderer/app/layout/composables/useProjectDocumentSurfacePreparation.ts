import { onBrowserIdle } from '@linnya/renderer-ui';
import { computed, onScopeDispose, watch } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { useCreatableDocumentTypes } from '@/app/plugins/composables';
import type { DocumentTypeContribution } from '@/app/plugins/types';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { useLayoutStore } from '../store/layoutStore';

/** 按已展开的项目树准备文档类型。只消费已有节点，不发起树读取或文档会话。 */
export function useProjectDocumentSurfacePreparation(): void {
  const tree = useWorkspaceTree();
  const enabled = useCreatableDocumentTypes();
  const visibleTypes = computed(() => new Set(tree.flatProjectTree.map(node => node.type)));
  const navigation = useNavigationScope();
  const layout = useLayoutStore();
  const usedTypes = new Set<string>();
  let previousProject: string | null = null;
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
    if (active && active.projectId === project) usedTypes.add(active.type);
    // 新项目的根节点尚未返回时保留停放槽；两个都有画布的项目可以直接交接。
    if (project && loading === project && loaded !== project) return;
    for (const type of types) {
      type.setSurfaceRetention?.(Boolean(project) && (
        (loaded === project && visible.has(type.nodeType)) || usedTypes.has(type.activeDocumentType)
      ));
    }
  }, { immediate: true, flush: 'post' });
  const pending = new Map<DocumentTypeContribution, AbortController>();
  watch(() => enabled.value.filter(type => type.prepareSurface && visibleTypes.value.has(type.nodeType)), types => {
    for (const [type, controller] of pending) {
      if (types.includes(type)) continue;
      controller.abort();
      pending.delete(type);
    }
    for (const type of types) {
      const prepare = type.prepareSurface;
      if (!prepare || pending.has(type)) continue;
      const controller = new AbortController();
      pending.set(type, controller);
      // 空闲回调没有超时；前台交互优先，真正打开文档也不依赖该回调执行。
      const cancel = onBrowserIdle(() => {
        // 文档窗格本身也是异步模块，首个插件文档可与编辑器一同载入。
        void Promise.all([import('../document/DocumentPane.vue'), prepare(controller.signal)]).catch(error => {
          if (!controller.signal.aborted) console.warn('[document-surface] 准备编辑器失败', type.nodeType, error);
        });
      });
      controller.signal.addEventListener('abort', cancel, { once: true });
    }
  }, { immediate: true, flush: 'post' });
  onScopeDispose(() => {
    for (const controller of pending.values()) controller.abort();
    for (const type of enabled.value) type.setSurfaceRetention?.(false);
  });
}
