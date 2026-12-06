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
}

/** 同目录重名时的处理：rename 自动加序号（侧边栏新建），reject 原样报重名（调用方要保留用户填的名字）。 */
export type WorkspaceDocumentNameConflict = 'rename' | 'reject';

export interface WorkspaceDocumentDuplicateRequest extends Omit<WorkspaceDocumentCreateRequest, 'initialMarkdown'> {
  readonly sourceDocumentId: string;
}

export interface WorkspaceDocumentLifecycleProvider {
  readonly displayName: string;
  readonly defaultDocumentName: string;
  readonly enabled: boolean;
  readonly disabledMessage: string;
  readonly create?: (
    request: WorkspaceDocumentCreateRequest,
  ) => Promise<{ readonly documentId: string }>;
  readonly duplicate?: (
    request: WorkspaceDocumentDuplicateRequest,
  ) => Promise<{ readonly documentId: string } | null>;
}

export type WorkspaceDocumentLifecycleProviderResolver = (
  documentType: string,
) => WorkspaceDocumentLifecycleProvider | undefined;
