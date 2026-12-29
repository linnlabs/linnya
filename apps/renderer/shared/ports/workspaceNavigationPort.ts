import type { NavigationScope } from '@/app/navigation';
import type { WorkspaceNodeDocumentNavigationRequest } from '@linnya/plugin-host-contract/renderer/workspaceNavigation';

export type { WorkspaceNodeDocumentNavigationRequest } from '@linnya/plugin-host-contract/renderer/workspaceNavigation';

/** 已发布的导航端口名称；scope 的唯一内部定义是 NavigationScope。 */
export type WorkspaceNavigationScope = NavigationScope;

// 中文说明：打开文档的 activeDocumentType 来自 renderer documentType registry。
export type WorkspaceNavigationDocumentType = string;
export type WorkspaceDocumentNavigationParameter = string | number | boolean | null;
export type WorkspaceDocumentNavigationParameters = Readonly<Record<string, WorkspaceDocumentNavigationParameter>>;

export interface WorkspaceDocumentNavigationRequest {
  documentId: string;
  type: WorkspaceNavigationDocumentType;
  projectId: string | null;
  displayName?: string | null;
  parentId?: string | null;
  parameters?: WorkspaceDocumentNavigationParameters;
}

export interface WorkspaceConversationNavigationRequest {
  conversationId: string;
  scope: WorkspaceNavigationScope;
  /** 点击决策卡通知或工作台入口需要打开对话并定位到指定卡片时携带，由导航层转交给对话域一次性消费。 */
  decisionCardId?: string | null;
  initialConversation?: {
    title?: string | null;
    createdAt?: number;
    lastEventAt?: number;
    userMessageCount?: number;
    projectId?: string | null;
    mode?: string;
  };
}

export interface WorkspaceWorkbenchNavigationRequest {
  readonly returning?: boolean;
  readonly projectId?: string | null;
  readonly needKind?: 'incoming' | null;
  readonly inboxItemId?: string | null;
  /** 从项目侧栏快捷方式进入时保留侧栏停留在当前项目，与定时任务页一致。 */
  readonly keepProjectSidebar?: boolean;
}

/**
 * 切换界面的动作都返回是否真的到达。等待旧文档保存或目标加载期间，后一次点击会接管前一次；
 * 被接管的返回 false，调用方不能再改选区、侧栏、对话或草稿。失败仍然抛错。
 */
export interface WorkspaceNavigationPort {
  openWorkspace(scope: WorkspaceNavigationScope): Promise<boolean>;
  openEmptyProjectFiles(projectId: string): Promise<boolean>;
  openKnowledgeBase(): Promise<boolean>;
  openPluginStore(): Promise<boolean>;
  /** 进入项目概览页：项目里所有文件的一览表。 */
  openProjectOverview(projectId: string): Promise<boolean>;
  /**
   * 进入定时任务页。带项目时侧栏保持在该项目、当前项目的任务列在前；`scheduledTaskId` 指定选中的任务。
   */
  openScheduledTasks(request: { readonly projectId: string | null; readonly scheduledTaskId?: string | null }): Promise<boolean>;
  /** 进入跨项目总览。`returning` 恢复离开前的位置；携带项目或来件编号时直接定位到「等你处理」对应筛选或原件。 */
  openWorkbench(request?: WorkspaceWorkbenchNavigationRequest): Promise<boolean>;
  /** 离开整页，恢复进入前的工作区：文档重新载入，对话、两栏摆放和侧栏回到原样。 */
  returnToWorkspace(): Promise<boolean>;
  /**
   * 工具卡/实体引用打开文档内目标时使用。
   * 优先复用 fileSession 的保存/关闭生命周期；只读 runtime 文档仍走 documentRuntimeLoaders。
   */
  openDocumentTarget(request: WorkspaceDocumentNavigationRequest): Promise<boolean>;
  openDocumentByNodeType(request: WorkspaceNodeDocumentNavigationRequest): Promise<boolean>;
  openConversation(request: WorkspaceConversationNavigationRequest): Promise<boolean>;
  /** 新建空白对话并显示出来；放在哪一栏与点开历史对话规则相同。 */
  openDraftConversation(scope: WorkspaceNavigationScope): Promise<boolean>;
  openDocument(request: WorkspaceDocumentNavigationRequest): Promise<boolean>;
  toggleWorkspacePanePlacement(): void;
  toggleWorkspaceRightPaneVisibility(): void;
  closeWorkspaceDocument(): Promise<void>;
}

let registeredPort: WorkspaceNavigationPort | null = null;

export function registerWorkspaceNavigationPort(port: WorkspaceNavigationPort): void {
  registeredPort = port;
}

export function getWorkspaceNavigationPort(): WorkspaceNavigationPort {
  if (!registeredPort) {
    throw new Error('[workspaceNavigationPort] port has not been registered');
  }
  return registeredPort;
}
