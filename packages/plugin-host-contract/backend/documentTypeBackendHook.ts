export interface DocumentTypeBackendStatement {
  readonly get: (...params: readonly unknown[]) => unknown;
  readonly all: (...params: readonly unknown[]) => unknown[];
  readonly run: (...params: readonly unknown[]) => unknown;
}

export interface DocumentTypeBackendTransaction {
  readonly immediate: () => void;
}

export interface DocumentTypeBackendDatabase {
  readonly prepare: (sql: string) => DocumentTypeBackendStatement;
  readonly transaction: (fn: () => void) => DocumentTypeBackendTransaction;
}

export interface DocumentTypeBackendReadDatabase {
  readonly prepare: (sql: string) => DocumentTypeBackendStatement;
}

/** 插件拥有其文档投影的媒体类型，Host 只要求非空字符串。 */
export type DocumentTypeBackendContentType = string;

export interface DocumentTypeBackendReadResult {
  readonly contentType: DocumentTypeBackendContentType;
  readonly text: string;
  readonly metadata?: Record<string, unknown>;
}

export type DocumentTypeDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface DocumentTypeDiagnostic {
  /**
   * error 表示本次内容不可用或被拒绝；warning 表示已写入但建议修正；
   * info 只用于提示 agent 复核，不应阻断后续工作。
   */
  readonly severity: DocumentTypeDiagnosticSeverity;
  readonly code: string;
  readonly message: string;
  readonly target?: string;
}

export interface DocumentTypeBackendCreateResult {
  readonly documentId: string;
  readonly toolResultData?: Record<string, unknown>;
  readonly diagnostics?: readonly DocumentTypeDiagnostic[];
}

export interface DocumentTypeBackendWriteResult {
  /** 由正文 owner 确认，未报告时不能从版本号或待审数量推断。 */
  readonly changed?: boolean;
  readonly versionNumber?: number;
  readonly toolResultData?: Record<string, unknown>;
  readonly diagnostics?: readonly DocumentTypeDiagnostic[];
}

export interface DocumentTypeBackendCreateParams {
  readonly context: import('./toolRuntime').PluginToolContext;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly content?: string;
  /**
   * 行动账本细账登记口，执行者与项目已由 Host 按这次工具调用绑定。插件在自己的提交事务里登记新建，
   * 带上自己的版本引用（`afterRef`），文档历史据此说出这一版是谁建的；登记过后 Host 不再补粗账。
   */
  readonly recordDocumentChange?: import('./documentChange').BackendPluginDocumentChangeRecorder;
}

export interface DocumentTypeBackendWriteParams {
  readonly context: import('./toolRuntime').PluginToolContext;
  readonly projectId: string;
  readonly documentId: string;
  readonly documentName: string;
  readonly content: string;
  /** edit_file 从当前 VFS 文本投影读到的稳定源版本身份。 */
  readonly expectedSourceKey?: string;
  /** 同 {@link DocumentTypeBackendCreateParams.recordDocumentChange}：插件在提交事务里登记这次更新和版本引用。 */
  readonly recordDocumentChange?: import('./documentChange').BackendPluginDocumentChangeRecorder;
}

export interface DocumentTypeBackendDuplicateParams {
  /** 专属标签的复制钩子在创建目标节点后取映射，用于在同一写事务内改写自己的视图。 */
  readonly readCopiedFieldIds?: (destinationDocumentId: string) => Readonly<Record<string, string>>;
  readonly context: import('./toolRuntime').PluginToolContext;
  readonly sourceDocumentId: string;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly name: string;
}

export interface DocumentTypeBackendEditorReadParams {
  readonly db: DocumentTypeBackendDatabase;
  readonly documentId: string;
  readonly documentName: string;
}

export interface DocumentTypeBackendEditorReadResult {
  readonly content: unknown;
  readonly pendingRevisions?: readonly unknown[];
}

export interface DocumentTypeBackendEditorWriteParams {
  readonly db: DocumentTypeBackendDatabase;
  readonly documentId: string;
  readonly documentName: string;
  readonly content: unknown;
}

export interface DocumentTypeBackendEditorWriteResult {
  readonly versionNumber?: number;
}

export interface DocumentTypeBackendDuplicateResult {
  readonly documentId: string;
}

export interface DocumentTypeBackendReadParams {
  readonly db: DocumentTypeBackendReadDatabase;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly nodePath: string;
  readonly viewKind?: string;
}

export type DocumentTypeBackendToolReadData = WorkspaceDocumentReadData;

export interface DocumentTypeBackendToolReadResult {
  readonly observation: string;
  readonly data: DocumentTypeBackendToolReadData;
}

export interface DocumentTypeBackendToolReadParams {
  readonly context: import('./toolRuntime').PluginToolContext;
  /** 工具原始参数：部分重型文档有参数化读取能力，原样透传给插件，Host 不为某个插件保留专属分支。 */
  readonly args?: Readonly<Record<string, unknown>>;
  readonly documentId: string;
  readonly documentName: string;
  readonly maxChars: number;
  readonly offsetChars: number;
  readonly structureOnly: boolean;
}

export interface DocumentTypeBackendProjectCharCountParams {
  readonly db: DocumentTypeBackendDatabase;
  readonly projectId: string;
}

export interface DocumentTypeBackendSystemViewSpec {
  readonly name: string;
  readonly viewKind: string;
}

export type DocumentTypeBackendWriteOperation = 'write' | 'edit';

export interface DocumentTypeBackendCreateObservationParams {
  readonly path: string;
  readonly inode: string;
  readonly result: DocumentTypeBackendCreateResult;
}

export interface DocumentTypeBackendWriteObservationParams {
  readonly path: string;
  readonly inode: string;
  readonly result: DocumentTypeBackendWriteResult;
  readonly operation: DocumentTypeBackendWriteOperation;
  readonly replacedCount?: number;
}

export interface DocumentTypeBackendHook {
  /** Host 随文档节点分配专属记录标签，复制时分配独立字段身份。 */
  readonly ownsRecordTag?: true;
  /** 声明该类型能容纳记录；从容器自己的布局读取新行应带的活动标签 ID。 */
  readonly readRecordTagIds?: (params: { readonly db: DocumentTypeBackendReadDatabase; readonly documentId: string }) => readonly string[];
  /** 删除领取对话时，由容器解释当前行的联动字段。只返回值，收回、校验和版本写入均归 Host。 */
  readonly readRecordClaimReleasePatch?: (params: {
    readonly db: DocumentTypeBackendReadDatabase;
    readonly documentId: string;
    readonly recordId: string;
    readonly fields: readonly import('./semanticFields').SemanticFieldDefinition[];
    readonly values: import('./semanticRecords').SemanticRecord['values'];
  }) => Readonly<Record<string, import('./semanticRecords').SemanticRecordValue | null>>;
  readonly preview?: import('@linnya/plugin-host-contract/backend/documentPreview').DocumentPreviewCapability;
  readonly history?: import('./documentHistory').DocumentHistoryCapability;
  readonly versionDiff?: import('./documentVersionDiff').DocumentVersionDiffCapability;
  /** 声明后这种文档就能写评论，规则见 `src/domains/comments/README.md`。 */
  readonly comments?: import('./documentComments').DocumentCommentsCapability;
  readonly docType: string;
  readonly displayName: string;
  readonly fileExtension?: string;
  readonly fileExtensions?: readonly string[];
  readonly systemView?: DocumentTypeBackendSystemViewSpec;
  readonly systemViews?: readonly DocumentTypeBackendSystemViewSpec[];
  readonly isEnabled?: () => boolean;
  readonly formatCreateObservation?: (params: DocumentTypeBackendCreateObservationParams) => string;
  readonly formatWriteObservation?: (params: DocumentTypeBackendWriteObservationParams) => string;
  readonly createDocument?: (
    params: DocumentTypeBackendCreateParams
  ) => Promise<DocumentTypeBackendCreateResult> | DocumentTypeBackendCreateResult;
  readonly writeDocument?: (
    params: DocumentTypeBackendWriteParams
  ) => Promise<DocumentTypeBackendWriteResult> | DocumentTypeBackendWriteResult;
  readonly readEditorDocument?: (
    params: DocumentTypeBackendEditorReadParams
  ) => DocumentTypeBackendEditorReadResult | null;
  readonly writeEditorDocument?: (
    params: DocumentTypeBackendEditorWriteParams
  ) => DocumentTypeBackendEditorWriteResult;
  readonly duplicateDocument?: (
    params: DocumentTypeBackendDuplicateParams
  ) =>
    | Promise<DocumentTypeBackendDuplicateResult | null>
    | DocumentTypeBackendDuplicateResult
    | null;
  readonly readDocument?: (
    params: DocumentTypeBackendToolReadParams
  ) => Promise<DocumentTypeBackendToolReadResult | null> | DocumentTypeBackendToolReadResult | null;
  readonly readVfsContent?: (
    params: DocumentTypeBackendReadParams
  ) => DocumentTypeBackendReadResult | null;
  readonly readProjectCharCount?: (params: DocumentTypeBackendProjectCharCountParams) => number;
}
import type { WorkspaceDocumentReadData } from '@app/schemas';
