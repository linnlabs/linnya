import { useNavigationScope } from '@/app/navigation';
import { refreshCustomAgents } from '@/domains/custom-agents';
import { useDocumentTabsStore } from '@/app/document-tabs';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { refreshProjectCatalog } from '@/domains/workspace/features/project-catalog';
import { projectGateway } from '@/shared/ipc/projectGateway';
import { WorkspaceOperationError } from '@/domains/workspace/definitions/workspaceOperationError';
import type { WorkspaceScene } from '../definitions/layoutState';
import { useLayoutStore } from '../store/layoutStore';
import { useWorkspaceReturnStore } from '../store/workspaceReturnStore';
import { useSidebarConversationHistoryRevealStore } from '../store/sidebarConversationHistoryRevealStore';
import { deactivateIfActiveDocument } from '@/domains/workspace/services/file-manager';
import { enterWorkspace, pendingNavigationSettled } from './workspaceNavigation';
import { startDraftConversation } from '@/domains/conversation/services/orchestration/startDraftConversation';

/** Desktop 删除成功后与外部项目删除共用收尾；失败不会提前改变导航或活动文档。 */
export async function deleteProjectFromSidebar(projectId: string): Promise<void> {
  const response = await projectGateway.delete(projectId);
  if (!response.success) throw new WorkspaceOperationError(response);
  await handleProjectDeleted(projectId);
}

/** 还在显示已删项目自己的内容；插件页、知识库等整页与项目无关。 */
function showsProject(scene: WorkspaceScene, projectId: string): boolean {
  if (scene.kind === 'workspace') return true;
  return 'projectId' in scene && scene.projectId === projectId;
}

/**
 * 退出已删除的项目。用户删除后又点了别处时以那一次为准：等它落定，不把画面拉回来；
 * 它到了与项目无关的整页时，只把范围和对话换成无项目的草稿；仍停在已删项目里就再退出一次。
 */
async function leaveDeletedProject(projectId: string): Promise<void> {
  const navigation = useNavigationScope();
  const assistant = { kind: 'linnya-assistant' } as const;
  let pending = pendingNavigationSettled();
  if (!pending) {
    if (await enterWorkspace(assistant, () => startDraftConversation(assistant))) return;
    pending = pendingNavigationSettled();
  }
  await pending;
  if (navigation.currentProjectId !== projectId) return;
  const layout = useLayoutStore();
  if (showsProject(layout.state.scene, projectId)) return leaveDeletedProject(projectId);
  startDraftConversation(assistant);
  layout.setSidebarNav('list');
}

/** 删除事实已提交；只退出失效项目，不干扰其他项目的导航与草稿。 */
export async function handleProjectDeleted(projectId: string): Promise<void> {
  const navigation = useNavigationScope();
  if (navigation.currentProjectId === projectId) {
    useSidebarConversationHistoryRevealStore().dismiss();
    const document = useLayoutStore().state.activeDocument;
    // 文档已随项目删除，先排入停用，避免离开时把它保存回不存在的项目。
    // 不等停用完成就登记离开：旧文档可能还在保存，期间点别处要能接管这次离开。
    const closing = document?.projectId === projectId ? deactivateIfActiveDocument(document.id) : undefined;
    await Promise.all([closing, leaveDeletedProject(projectId)]);
  }
  // 删除项目时数据库会一并去掉 Agent 上的项目标签，Agent 列表要重读，@ 列表和管理页才会改到“所有项目”。
  await Promise.all([refreshProjectCatalog(), refreshCustomAgents()]);
  const projects = useWorkspaceProjectsStore();
  if (projects.activeProjectId === projectId) projects.clearActiveProject();
  const tree = useWorkspaceTree();
  if (tree.loadedProjectId === projectId) tree.clearTree();
  navigation.forgetLastActiveConversation({ kind: 'project', projectId });
  useDocumentTabsStore().forgetProject(projectId);
  useWorkspaceReturnStore().forgetProject(projectId);
}
