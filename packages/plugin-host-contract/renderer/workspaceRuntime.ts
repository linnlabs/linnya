import type { UserFacingMessage, WorkspaceMutationEvent } from '@app/schemas';

export type OperationResult<T = unknown> =
  | { success: true; data?: T }
  | { success: false; error: string; userMessage?: UserFacingMessage; diagnostic?: PluginOperationDiagnostic };

export type OperationResultWithData<T> =
  | { success: true; data: T }
  | { success: false; error: string; userMessage?: UserFacingMessage; diagnostic?: PluginOperationDiagnostic };

export type PluginOperationDiagnosticCode =
  | 'validation'
  | 'missing'
  | 'disabled'
  | 'permission_denied'
  | 'missing_handler'
  | 'crash';

export interface PluginOperationDiagnostic {
  code: PluginOperationDiagnosticCode;
  pluginId?: string;
  channel?: string;
  message: string;
}

export type FileSessionDescriptor = {
  documentId: string;
  displayName?: string | null;
  type: string;
  payload?: Record<string, unknown>;
  openSignal?: AbortSignal;
};

export type FileSaveReason =
  | 'manual'
  | 'auto'
  | 'pre-save-hook'
  | 'view-switch'
  | 'before-unload'
  | 'ai-invoke';

export type FileSaveContext = {
  reason: FileSaveReason;
  session: FileSessionDescriptor;
};

export type FileTypeLifecycleHandler = {
  type: string;
  /**
   * 重型文档可要求 host 先完成 open 预取，再挂载 surface。
   */
  deferSetFilePathUntilOpen?: boolean;
  open(session: FileSessionDescriptor): Promise<void>;
  /** owner 根据已提交快照更新 dirty；成功返回不授权 Host 清除请求期间的新输入。 */
  save?(context: FileSaveContext): Promise<boolean>;
  close?(session: FileSessionDescriptor): Promise<void>;
};

export interface CreateWorkspaceDocumentInput {
  projectId: string;
  name: string;
  parentId?: string | null;
  type?: string;
  /**
   * 初始正文的 Markdown 文本，只有 Markdown 文档（type 缺省或 `document`）接受；
   * 宿主解析后与文档节点在同一事务里落库，其他类型带正文时整次创建失败。
   */
  markdown?: string;
  /**
   * 同一文件夹已有同名文件时：`rename`（缺省）自动加序号；`reject` 不创建并返回失败，
   * 失败里的 `userMessage` 是给用户看的重名说明，调用方可以保留用户填的名字让他改。
   */
  nameConflict?: 'rename' | 'reject';
}

export interface CreateWorkspaceDocumentOutput {
  documentId: string;
}

/** 项目里的一个文件夹；`parentId` 为 null 表示在项目根目录下。 */
export interface WorkspaceFolderEntry {
  id: string;
  name: string;
  parentId: string | null;
}

export interface ListWorkspaceFoldersOutput {
  folders: readonly WorkspaceFolderEntry[];
  /** 请求里那篇文档当前所在的文件夹（null 为根目录），用作新建同级文档的默认位置。 */
  documentParentId: string | null;
}

export interface WorkspaceNotificationOptions {
  readonly action?: { readonly label: string; readonly onClick: () => void | Promise<void> };
  /** 未保存的内容等需要用户处理的报错，保留到关闭或操作。 */
  readonly persistent?: boolean;
  /** 可重试的报错按操作和目标保留，成功后用同一个键撤回。 */
  readonly recoveryKey?: string;
}

export type WorkspaceRuntimePort = {
  subscribeMutations(callback: (event: WorkspaceMutationEvent) => void): () => void;
  getCurrentProjectId(): string | null;
  getActiveFileSession(): FileSessionDescriptor | null;
  markActiveFileDirty(dirty?: boolean): void;
  isActiveFileDirty(): boolean;
  setActiveFileDirty(dirty: boolean): void;
  setActiveFileLoading(loading: boolean): void;
  setActiveFileSaving(saving: boolean): void;
  showNotification(message: string, type: 'info' | 'success' | 'warning' | 'error', options?: WorkspaceNotificationOptions): void;
  hideNotification(recoveryKey: string): void;
  confirm(options: WorkspaceConfirmOptions): Promise<boolean>;
  notifyDocumentOpened(args: { documentId: string }): Promise<OperationResult<void>>;
  readDocument(args: { documentId: string }): Promise<OperationResultWithData<{ content: unknown }>>;
  saveDocument(args: { documentId: string; content: unknown }): Promise<OperationResult<void>>;
  createDocument(args: CreateWorkspaceDocumentInput): Promise<OperationResultWithData<CreateWorkspaceDocumentOutput>>;
  listFolders(args: { projectId: string; documentId: string }): Promise<OperationResultWithData<ListWorkspaceFoldersOutput>>;
  deleteDocument(args: { documentId: string }): Promise<OperationResult<void>>;
};

export interface WorkspaceConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDangerousAction?: boolean;
}

export declare class FileSessionOpenCancelledError extends Error {
  constructor(session: FileSessionDescriptor);
}

export declare function isFileSessionOpenCancelledError(error: unknown): error is FileSessionOpenCancelledError;
export declare function throwIfFileSessionOpenCancelled(session: FileSessionDescriptor): void;
export declare function registerWorkspaceRuntimePort(port: WorkspaceRuntimePort): void;
export declare function resetWorkspaceRuntimePortForTests(): void;
export declare function getActiveFileSession(): FileSessionDescriptor | null;
export declare function getCurrentWorkspaceProjectId(): string | null;
export declare function markActiveFileDirty(dirty?: boolean): void;
export declare function isActiveFileDirty(): boolean;
export declare function setActiveFileDirty(dirty: boolean): void;
export declare function setActiveFileLoading(loading: boolean): void;
export declare function setActiveFileSaving(saving: boolean): void;
export declare function showWorkspaceNotification(
  message: string,
  type: 'info' | 'success' | 'warning' | 'error',
  options?: WorkspaceNotificationOptions,
): void;
export declare function documentSaveNotificationKey(documentId: string): string;
export declare function projectAssociationNotificationKey(projectId: string): string;
export declare function hideWorkspaceNotification(recoveryKey: string): void;
export declare function confirmWorkspaceAction(options: WorkspaceConfirmOptions): Promise<boolean>;
export declare function notifyWorkspaceDocumentOpened(args: { documentId: string }): Promise<OperationResult<void>>;
export declare function readWorkspaceDocument(
  args: { documentId: string },
): Promise<OperationResultWithData<{ content: unknown }>>;
export declare function saveWorkspaceDocument(args: { documentId: string; content: unknown }): Promise<OperationResult<void>>;
export declare function createWorkspaceDocument(
  args: CreateWorkspaceDocumentInput,
): Promise<OperationResultWithData<CreateWorkspaceDocumentOutput>>;
/** 列出项目全部文件夹，并给出指定文档所在的文件夹。 */
export declare function listWorkspaceFolders(
  args: { projectId: string; documentId: string },
): Promise<OperationResultWithData<ListWorkspaceFoldersOutput>>;
/** 删除文档，与侧边栏删除相同：之后文件列表、搜索与引用都不再出现它，界面上没有恢复入口。 */
export declare function deleteWorkspaceDocument(args: { documentId: string }): Promise<OperationResult<void>>;

export declare function subscribeWorkspaceMutations(callback: (event: WorkspaceMutationEvent) => void): () => void;

/**
 * 从宿主文件树拖出条目时放进 DataTransfer 的数据类型名，画布等插件靠它们接收拖入的文档。
 * 拖动途中浏览器只给类型名、不给内容，所以文件夹另外打一个 `folder` 标记，接收方悬停时就能拒绝。
 * 取值写成字面量类型：宿主常量用 `satisfies` 对齐，任何一边改名都会在类型检查时报错。
 */
export interface WorkspaceTreeDragTypes {
  /** 值是被拖条目的 id（文档与文件夹都有）。 */
  readonly itemId: 'application/x-tree-item-id';
  /** 只在拖文件夹时出现，值没有含义。 */
  readonly folder: 'application/x-tree-item-folder';
}

export declare const WORKSPACE_TREE_DRAG_TYPES: WorkspaceTreeDragTypes;
