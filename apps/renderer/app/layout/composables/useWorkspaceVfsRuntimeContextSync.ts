import { watch } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { useLayoutStore } from '../store/layoutStore';
import { shouldReloadProjectTreeForVfsRuntimeContextChange } from '../functions/workspaceVfsRuntimeContext';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { useWorkspaceTree } from '@/domains/workspace/tree';

/**
 * 同步 conversation runtime context 到 workspace VFS。
 *
 * 中文说明：
 * - 会话相关虚拟资源由 app/layout 统一把 conversationId 注入 VFS；
 * - 这个跨 domain 协作不能写在 workspace 文件树组件里，否则 UI 展示会暗中触发树刷新；
 * - app/layout 作为组合层只负责连接两个 domain 的窄状态，不持有具体业务规则。
 */
export function useWorkspaceVfsRuntimeContextSync(): void {
  const assistantStore = useAssistantStore();
  const treeStore = useWorkspaceTree();
  const projectsStore = useWorkspaceProjectsStore();
  const layoutStore = useLayoutStore();
  const navigation = useNavigationScope();

  watch(
    [() => navigation.currentProjectId, () => assistantStore.activeConversationId],
    async ([activeProjectId, conversationId], [previousProjectId, previousConversationId]) => {
      const nextConversationId = conversationId || null;
      treeStore.setVfsRuntimeContext({
        conversationId: nextConversationId,
        instanceId: 'default',
      });

      // 概览、定时任务和文档可以单独挂载；树随已提交的项目身份切换，同时作废旧项目的在途读取。
      if (activeProjectId !== previousProjectId) {
        treeStore.clearTree();
        if (activeProjectId) {
          projectsStore.markActiveProject(activeProjectId);
          await treeStore.ensureProjectTreeLoaded(activeProjectId);
        } else {
          projectsStore.clearActiveProject();
        }
        return;
      }
      if (!activeProjectId) return;

      if (!shouldReloadProjectTreeForVfsRuntimeContextChange({
        previousConversationId: previousConversationId || null,
        nextConversationId,
        sidebarNav: layoutStore.state.sidebarNav,
        sidebarMode: layoutStore.state.sidebarMode,
        activeProjectId,
      })) {
        return;
      }

      await treeStore.loadProjectTree(activeProjectId);
    },
    { immediate: true },
  );
}
