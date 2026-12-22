import { loadProjectCatalog } from '@/domains/workspace/features/project-catalog';
import { onMounted } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useNavigationScope } from '@/app/navigation';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { startDraftConversation } from '@/domains/conversation/services/orchestration/startDraftConversation';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';

function findStartupProjectId(
  lastProjectId: string | null,
  projects: { id: string }[]
): string | null {
  if (lastProjectId && projects.some(project => project.id === lastProjectId)) {
    return lastProjectId;
  }

  return projects[0]?.id ?? null;
}

/**
 * 启动时进入“项目的新对话”。
 *
 * 中文说明：
 * - 项目入口默认就是该项目下的空白草稿对话；
 * - 历史会话只在用户从历史列表显式选择时加载；
 * - 如果上次项目不存在，则落到第一个可用项目；项目列表加载失败时才回到 Linnya 助手。
 */
export function useStartupNavigationScope(): void {
  const navigationScope = useNavigationScope();
  const projectsStore = useWorkspaceProjectsStore();
  const layoutStore = useLayoutStore();
  const navigation = getWorkspaceNavigationPort();

  onMounted(async () => {
    const initialScene = layoutStore.state.scene.kind;
    await loadProjectCatalog();
    // 项目列表读完之前，插件商店、知识库这些入口已经能点；用户去了那里就不再拉回启动项目。
    if (layoutStore.state.scene.kind !== initialScene) return;

    const startupProjectId = findStartupProjectId(
      navigationScope.currentProjectId,
      projectsStore.projects
    );

    if (startupProjectId) {
      // scope 由统一导航在文档 runtime 收尾后提交，项目 store 只同步领域投影。
      // 用户已经先点了别处时不再改回启动项目。
      if (!await navigation.openWorkspace({ kind: 'project', projectId: startupProjectId })) return;
      projectsStore.markActiveProject(startupProjectId);
      startDraftConversation({ kind: 'project', projectId: startupProjectId });
      return;
    }

    if (await navigation.openWorkspace({ kind: 'linnya-assistant' })) startDraftConversation({ kind: 'linnya-assistant' });
  });
}
