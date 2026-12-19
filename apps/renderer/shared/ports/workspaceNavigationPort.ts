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

export interface WorkspaceNavigationPort {
  openWorkspace(scope: WorkspaceNavigationScope): Promise<void>;
  openEmptyProjectFiles(projectId: string): Promise<void>;
  openKnowledgeBase(): Promise<void>;
  openPluginStore(): Promise<void>;
  /** 进入项目概览页：项目里所有文件的一览表。 */
  openProjectOverview(projectId: string): Promise<void>;
  /**
   * 进入定时任务页。带项目时侧栏保持在该项目、当前项目的任务列在前；`scheduledTaskId` 指定选中的任务。
   */
  openScheduledTasks(request: { readonly projectId: string | null; readonly scheduledTaskId?: string | null }): Promise<void>;
  /** 进入跨项目工作台。`returning` 表示从工作台点进别处后返回，页面恢复离开前的位置。 */
  openWorkbench(request?: { readonly returning?: boolean }): Promise<void>;
  /** 离开整页，恢复进入前的工作区：文档重新载入，对话、两栏摆放和侧栏回到原样。 */
  returnToWorkspace(): Promise<void>;
  /**
   * 工具卡/实体引用打开文档内目标时使用。
   * 优先复用 fileSession 的保存/关闭生命周期；只读 runtime 文档仍走 documentRuntimeLoaders。
   */
  openDocumentTarget(request: WorkspaceDocumentNavigationRequest): Promise<void>;
  openDocumentByNodeType(request: WorkspaceNodeDocumentNavigationRequest): Promise<void>;
  openConversation(request: WorkspaceConversationNavigationRequest): Promise<void>;
  /** 新建空白对话并显示出来；放在哪一栏与点开历史对话规则相同。 */
  openDraftConversation(scope: WorkspaceNavigationScope): Promise<void>;
  openDocument(request: WorkspaceDocumentNavigationRequest): Promise<void>;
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
