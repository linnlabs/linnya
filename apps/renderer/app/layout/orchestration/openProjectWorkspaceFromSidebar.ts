import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { startDraftConversation } from '@/domains/conversation/services/orchestration/startDraftConversation';
import {
  areNavigationScopesEqual,
  useNavigationScope,
  type ProjectNavigationScope,
} from '@/app/navigation';
import { enterWorkspace } from './workspaceNavigation';

/**
 * 从侧边栏进入项目工作区。
 *
 * 中文说明：scope 只能由 workspaceNavigation 在文档保存并停用后提交。
 * 如果这里提前改 scope，导航会把跨项目切换误判为重复进入当前项目，
 * 从而保留上一个项目的 activeDocument。
 *
 * 返回 false 表示等待旧文档保存期间用户已经去了别处，项目没有打开，调用方不能继续后面的步骤。
 */
export async function openProjectWorkspaceFromSidebar(
  projectId: string,
  options: { startNewConversation?: boolean } = {},
): Promise<boolean> {
  const navigationScope = useNavigationScope();
  const targetScope: ProjectNavigationScope = { kind: 'project', projectId };
  const isSameProjectScope = areNavigationScopesEqual(
    navigationScope.currentScope,
    targetScope,
  );

  if (!await enterWorkspace(targetScope)) return false;

  useWorkspaceProjectsStore().markActiveProject(projectId);
  if (!isSameProjectScope || options.startNewConversation) {
    startDraftConversation(targetScope);
  }

  await useWorkspaceTree().ensureProjectTreeLoaded(projectId);
  return true;
}
