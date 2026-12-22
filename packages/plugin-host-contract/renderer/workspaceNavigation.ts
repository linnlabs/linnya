export type WorkspaceNavigationScope =
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'linnya-assistant' };

export type WorkspaceNavigationDocumentType = string;
export type WorkspaceDocumentNavigationParameter = string | number | boolean | null;
export type WorkspaceDocumentNavigationParameters = Readonly<Record<string, WorkspaceDocumentNavigationParameter>>;

export interface WorkspaceDocumentNavigationRequest {
  readonly documentId: string;
  readonly type: WorkspaceNavigationDocumentType;
  readonly projectId: string | null;
  readonly displayName?: string | null;
  readonly parentId?: string | null;
  readonly parameters?: WorkspaceDocumentNavigationParameters;
}

/** Workspace持久节点类型与界面activeDocumentType是两种身份，由Host registry负责映射。 */
export interface WorkspaceNodeDocumentNavigationRequest extends Omit<WorkspaceDocumentNavigationRequest, 'type'> {
  readonly nodeType: string;
}

export interface WorkspaceConversationNavigationRequest {
  readonly conversationId: string;
  readonly scope: WorkspaceNavigationScope;
  readonly initialConversation?: {
    readonly title?: string | null;
    readonly createdAt?: number;
    readonly lastEventAt?: number;
    readonly projectId?: string | null;
    readonly mode?: string;
  };
}

/**
 * 打开动作返回是否真的到达目标。等待期间被用户的后一次点击接管时为 false，
 * 调用方不再定位或修改界面；打开失败仍然抛错。
 */
export interface WorkspaceNavigationPort {
  openWorkspace(scope: WorkspaceNavigationScope): Promise<boolean>;
  openKnowledgeBase(): Promise<boolean>;
  openPluginStore(): Promise<boolean>;
  openDocumentTarget(request: WorkspaceDocumentNavigationRequest): Promise<boolean>;
  openDocumentByNodeType(request: WorkspaceNodeDocumentNavigationRequest): Promise<boolean>;
  openConversation(request: WorkspaceConversationNavigationRequest): Promise<boolean>;
  openDocument(request: WorkspaceDocumentNavigationRequest): Promise<boolean>;
  toggleWorkspacePanePlacement(): void;
  toggleWorkspaceRightPaneVisibility(): void;
  closeWorkspaceDocument(): Promise<void>;
}

export declare function getWorkspaceNavigationPort(): WorkspaceNavigationPort;

/** 仅打开 http、https 和 mailto 链接，由宿主负责平台调用。 */
export declare function openRendererExternalLink(url: string): Promise<boolean>;
