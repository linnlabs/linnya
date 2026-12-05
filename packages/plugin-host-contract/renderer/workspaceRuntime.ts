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
  content?: unknown;
  type?: string;
}

export interface CreateWorkspaceDocumentOutput {
  documentId: string;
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
  showNotification(message: string, type: 'info' | 'success' | 'warning' | 'error', duration?: number): void;
  confirm(options: WorkspaceConfirmOptions): Promise<boolean>;
  notifyDocumentOpened(args: { documentId: string }): Promise<OperationResult<void>>;
  readDocument(args: { documentId: string }): Promise<OperationResultWithData<{ content: unknown }>>;
  saveDocument(args: { documentId: string; content: unknown }): Promise<OperationResult<void>>;
  createDocument(args: CreateWorkspaceDocumentInput): Promise<OperationResultWithData<CreateWorkspaceDocumentOutput>>;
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
  duration?: number,
): void;
export declare function confirmWorkspaceAction(options: WorkspaceConfirmOptions): Promise<boolean>;
export declare function notifyWorkspaceDocumentOpened(args: { documentId: string }): Promise<OperationResult<void>>;
export declare function readWorkspaceDocument(
  args: { documentId: string },
): Promise<OperationResultWithData<{ content: unknown }>>;
export declare function saveWorkspaceDocument(args: { documentId: string; content: unknown }): Promise<OperationResult<void>>;
export declare function createWorkspaceDocument(
  args: CreateWorkspaceDocumentInput,
): Promise<OperationResultWithData<CreateWorkspaceDocumentOutput>>;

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
