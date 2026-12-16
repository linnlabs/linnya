import type { WorkspaceMutationEvent } from '@app/schemas';
import type {
  CreateWorkspaceDocumentInput,
  CreateWorkspaceDocumentOutput,
  FileSessionDescriptor,
  ListWorkspaceFoldersOutput,
  OperationResult,
  OperationResultWithData,
  WorkspaceConfirmOptions,
  WorkspaceNotificationOptions,
  WorkspaceRuntimePort,
} from '@linnya/plugin-host-contract/renderer/workspaceRuntime';

/**
 * @file workspaceRuntime.ts
 * @description 渲染端 workspace / 文件生命周期宿主能力契约。
 *
 * 中文说明：
 * - 这里不能直接 re-export host file-manager / workspaceGateway：
 *   host file-manager 入口只装配平台 handler 与插件注册能力，并实例化 Electron IPC gateway；
 * - 插件包只依赖本文件里的窄契约，真实 host 能力由 app-level installer 注册进来。
 */

export type {
  CreateWorkspaceDocumentInput,
  CreateWorkspaceDocumentOutput,
  FileSaveContext,
  FileSaveReason,
  FileSessionDescriptor,
  FileTypeLifecycleHandler,
  ListWorkspaceFoldersOutput,
  OperationResult,
  OperationResultWithData,
  PluginOperationDiagnostic,
  PluginOperationDiagnosticCode,
  WorkspaceConfirmOptions,
  WorkspaceFolderEntry,
  WorkspaceNotificationOptions,
  WorkspaceRuntimePort,
  WorkspaceTreeDragTypes,
} from '@linnya/plugin-host-contract/renderer/workspaceRuntime';
// 文件树拖放类型名是宿主定义的常量；插件读这一份，不自己写字面量。
export { WORKSPACE_TREE_DRAG_TYPES } from '@/domains/workspace/definitions/workspaceTreeDrag';

export { documentSaveNotificationKey, projectAssociationNotificationKey } from '@/app/notification/functions/recoveryKeys';

export class FileSessionOpenCancelledError extends Error {
  constructor(session: FileSessionDescriptor) {
    super(`[plugin-sdk] 文件打开动作已取消: ${session.type}:${session.documentId}`);
    this.name = 'FileSessionOpenCancelledError';
  }
}

export function isFileSessionOpenCancelledError(error: unknown): error is FileSessionOpenCancelledError {
  return error instanceof Error && error.name === 'FileSessionOpenCancelledError';
}

export function throwIfFileSessionOpenCancelled(session: FileSessionDescriptor): void {
  if (session.openSignal?.aborted) {
    throw new FileSessionOpenCancelledError(session);
  }
}

let workspaceRuntimePort: WorkspaceRuntimePort | null = null;

export function registerWorkspaceRuntimePort(port: WorkspaceRuntimePort): () => void {
  workspaceRuntimePort = port;
  return () => {
    if (workspaceRuntimePort === port) {
      workspaceRuntimePort = null;
    }
  };
}

export function resetWorkspaceRuntimePortForTests(): void {
  workspaceRuntimePort = null;
}

function getWorkspaceRuntimePort(): WorkspaceRuntimePort {
  if (!workspaceRuntimePort) {
    throw new Error('[plugin-sdk/workspaceRuntime] workspace runtime port 尚未注册');
  }
  return workspaceRuntimePort;
}

export function getActiveFileSession(): FileSessionDescriptor | null {
  return getWorkspaceRuntimePort().getActiveFileSession();
}

export function getCurrentWorkspaceProjectId(): string | null {
  return getWorkspaceRuntimePort().getCurrentProjectId();
}

export function markActiveFileDirty(dirty = true): void {
  getWorkspaceRuntimePort().markActiveFileDirty(dirty);
}

export function isActiveFileDirty(): boolean {
  return getWorkspaceRuntimePort().isActiveFileDirty();
}

export function setActiveFileDirty(dirty: boolean): void {
  getWorkspaceRuntimePort().setActiveFileDirty(dirty);
}

export function setActiveFileLoading(loading: boolean): void {
  getWorkspaceRuntimePort().setActiveFileLoading(loading);
}

export function setActiveFileSaving(saving: boolean): void {
  getWorkspaceRuntimePort().setActiveFileSaving(saving);
}

export function showWorkspaceNotification(
  message: string,
  type: 'info' | 'success' | 'warning' | 'error',
  options?: WorkspaceNotificationOptions,
): void {
  getWorkspaceRuntimePort().showNotification(message, type, options);
}

export function hideWorkspaceNotification(recoveryKey: string): void {
  getWorkspaceRuntimePort().hideNotification(recoveryKey);
}

export function confirmWorkspaceAction(options: WorkspaceConfirmOptions): Promise<boolean> {
  return getWorkspaceRuntimePort().confirm(options);
}

export function notifyWorkspaceDocumentOpened(args: { documentId: string }): Promise<OperationResult<void>> {
  return getWorkspaceRuntimePort().notifyDocumentOpened(args);
}

export function readWorkspaceDocument(
  args: { documentId: string },
): Promise<OperationResultWithData<{ content: unknown }>> {
  return getWorkspaceRuntimePort().readDocument(args);
}

export function saveWorkspaceDocument(args: { documentId: string; content: unknown }): Promise<OperationResult<void>> {
  return getWorkspaceRuntimePort().saveDocument(args);
}

export function createWorkspaceDocument(
  args: CreateWorkspaceDocumentInput,
): Promise<OperationResultWithData<CreateWorkspaceDocumentOutput>> {
  return getWorkspaceRuntimePort().createDocument(args);
}

export function listWorkspaceFolders(
  args: { projectId: string; documentId: string },
): Promise<OperationResultWithData<ListWorkspaceFoldersOutput>> {
  return getWorkspaceRuntimePort().listFolders(args);
}

export function deleteWorkspaceDocument(args: { documentId: string }): Promise<OperationResult<void>> {
  return getWorkspaceRuntimePort().deleteDocument(args);
}

export function subscribeWorkspaceMutations(callback: (event: WorkspaceMutationEvent) => void): () => void {
  return getWorkspaceRuntimePort().subscribeMutations(callback);
}
