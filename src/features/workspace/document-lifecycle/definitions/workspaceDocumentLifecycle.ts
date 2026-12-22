export interface WorkspaceDocumentLifecycleNode {
  readonly id: string;
  readonly project_id: string | null;
  readonly parent_id: string | null;
  readonly type: string;
  readonly name: string;
}

export interface WorkspaceDocumentLifecycleNodePort {
  readonly getNode: (nodeId: string) => WorkspaceDocumentLifecycleNode | null;
  readonly createAvailableSiblingName: (params: {
    readonly projectId: string;
    readonly parentId: string | null;
    readonly desiredName: string;
  }) => string;
  readonly createAvailableSiblingCopyName: (params: {
    readonly projectId: string;
    readonly parentId: string | null;
    readonly sourceName: string;
  }) => string;
}

export interface WorkspaceDocumentCreateRequest {
  readonly projectId: string;
  readonly parentId: string | null;
  readonly name: string;
  /**
   * 初始正文（Markdown 文本）。缺省时按类型的默认空文档创建；
   * 给了正文时必须和节点在同一事务里落库，不支持的类型直接拒绝，不能静默丢掉正文。
   */
  readonly initialMarkdown?: string;
  /**
   * 初始正文里 `[@ref]` 对应的来源快照，键是 ref。Workspace 不认识引用格式，
   * 由正文类型自己接纳；没有对应快照的 ref 保持原样文字。
   */
  readonly initialCitations?: Readonly<Record<string, unknown>>;
  /**
   * 初始正文是哪段对话里的回答。给了它，正文类型就按“用户没有机会改正”处理：收下这段对话里能收的图片并回报
   * 没带上的张数，不合格的块按原文留下；不给时仍按正文类型的严格规则，一处不合格整次失败。
   */
  readonly initialAnswerConversationId?: string;
}

export interface WorkspaceDocumentCreateResult {
  readonly documentId: string;
  /** 初始正文里没能带进文档的图片张数；全部带上时不出现。 */
  readonly omittedImageCount?: number;
}

/** 同目录重名时的处理：rename 自动加序号（侧边栏新建），reject 原样报重名（调用方要保留用户填的名字）。 */
export type WorkspaceDocumentNameConflict = 'rename' | 'reject';

export interface WorkspaceDocumentDuplicateRequest extends Omit<WorkspaceDocumentCreateRequest, 'initialMarkdown' | 'initialCitations' | 'initialAnswerConversationId'> {
  readonly sourceDocumentId: string;
}

export interface WorkspaceDocumentLifecycleProvider {
  readonly displayName: string;
  readonly defaultDocumentName: string;
  readonly enabled: boolean;
  readonly disabledMessage: string;
  readonly create?: (
    request: WorkspaceDocumentCreateRequest,
  ) => Promise<WorkspaceDocumentCreateResult>;
  readonly duplicate?: (
    request: WorkspaceDocumentDuplicateRequest,
  ) => Promise<{ readonly documentId: string } | null>;
}

export type WorkspaceDocumentLifecycleProviderResolver = (
  documentType: string,
) => WorkspaceDocumentLifecycleProvider | undefined;
