/**
 * @file src/electron-main/preload/modules/workspace-preload.ts
 *
 * @description Workspace / 文档相关的 preload API。
 *
 * 说明：这里暴露的是“渲染进程调用主进程 IPC”的薄包装，不承载业务逻辑。
 */

import type { IpcRenderer, IpcRendererEvent } from 'electron';
import {
  PROJECT_TRASH_CHANNEL, ProjectTrashResultSchema, type ProjectTrashRequest,
  WORKSPACE_MUTATION_CHANNEL,
  type WorkspaceMutationEvent,
  type MarkdownRevisionRequest,
} from '@app/schemas';
import type {
  CreateProjectArgs,
  UpdateProjectArgs,
  DeleteProjectArgs,
  ListNodesArgs,
  ListVfsNodesArgs,
  ReadVfsNodeArgs,
  SearchVfsNodesArgs,
  CreateFolderArgs,
  CreateDocumentArgs,
  ListFoldersArgs,
  DeleteNodeArgs,
  RenameNodeArgs,
  DuplicateNodeArgs,
  MoveNodeArgs,
  InspectNodeTransferArgs,
  TransferNodeArgs,
  ReadDocumentArgs,
  SaveDocumentArgs,
  SetPendingRevisionsBatchArgs,
  NotifyDocumentOpenedArgs,
  GetRecentDocumentsArgs,
  AudioBlockGetAllContentArgs,
  AudioBlockUpdateNoteArgs,
  AudioBlockUpdateTranscriptArgs,
  AudioBlockUpdateSummaryArgs,
} from '../types';

export function buildWorkspacePreloadApi(ipcRenderer: IpcRenderer) {
  return {
    manageProjectTrash: async (request: ProjectTrashRequest) => ProjectTrashResultSchema.parse(await ipcRenderer.invoke(PROJECT_TRASH_CHANNEL, request)),
    'document-references:deletion-preview': (request: { nodeIds: readonly string[] }): Promise<unknown> => ipcRenderer.invoke('document-references:deletion-preview', request),
    'document-references:search': (request: import('zod').input<typeof import('@app/schemas').DocumentReferenceSearchRequestSchema>): Promise<unknown> => ipcRenderer.invoke('document-references:search', request),
    'document-references:backlinks': (request: import('@app/schemas').DocumentBacklinksRequest): Promise<unknown> => ipcRenderer.invoke('document-references:backlinks', request),
    'document-references:occurrences': (request: { projectId: string; documentId: string }): Promise<unknown> => ipcRenderer.invoke('document-references:occurrences', request),
    'document-references:link-mention': (request: import('@app/schemas').DocumentMentionLinkRequest): Promise<unknown> => ipcRenderer.invoke('document-references:link-mention', request),
    'document-references:resolve': (request: { projectId: string; documentId: string }): Promise<unknown> => ipcRenderer.invoke('document-references:resolve', request),
    'markdown-block-extraction:preview': (request: import('@app/schemas').MarkdownBlockExtractionRequest): Promise<unknown> => ipcRenderer.invoke('markdown-block-extraction:preview', request),
    'markdown-block-extraction:extract': (request: import('@app/schemas').MarkdownBlockExtractionCommit): Promise<unknown> => ipcRenderer.invoke('markdown-block-extraction:extract', request),
    'document-preview:types': (): Promise<unknown> => ipcRenderer.invoke('document-preview:types'),
    'document-preview:read': (request: import('@app/schemas').DocumentPreviewRequest): Promise<unknown> => ipcRenderer.invoke('document-preview:read', request),
    'document-preview:read-image': (request: import('@app/schemas').DocumentPreviewImageRequest): Promise<unknown> => ipcRenderer.invoke('document-preview:read-image', request),
    'markdown-images:resolve-files': (request: import('@app/schemas').MarkdownImageFilesRequest): Promise<unknown> => ipcRenderer.invoke('markdown-images:resolve-files', request),
    'document-history:list': (request: { documentId: string }): Promise<unknown> => ipcRenderer.invoke('document-history:list', request),
    'document-history:restore': (request: import('@app/schemas').DocumentVersionRestoreRequest): Promise<unknown> => ipcRenderer.invoke('document-history:restore', request),
    'document-comments:list': (request: import('@app/schemas').DocumentCommentListRequest): Promise<unknown> => ipcRenderer.invoke('document-comments:list', request),
    'document-comments:apply': (request: import('@app/schemas').DocumentCommentApplyRequest): Promise<unknown> => ipcRenderer.invoke('document-comments:apply', request),
    'document-comments:agent-runs:list': (request: import('@app/schemas').DocumentCommentAgentRunsListRequest): Promise<unknown> => ipcRenderer.invoke('document-comments:agent-runs:list', request),
    'document-comments:agent-runs:start': (request: import('@app/schemas').DocumentCommentAgentRunsStartRequest): Promise<unknown> => ipcRenderer.invoke('document-comments:agent-runs:start', request),
    'document-comments:agent-runs:stop': (request: import('@app/schemas').DocumentCommentAgentRunsStopRequest): Promise<unknown> => ipcRenderer.invoke('document-comments:agent-runs:stop', request),
    // --- Workspace ---
    'workspace:create-project': (args: CreateProjectArgs) => ipcRenderer.invoke('workspace:create-project', args),
    'workspace:ensure-default-project': () => ipcRenderer.invoke('workspace:ensure-default-project'),
    'workspace:list-project-templates': () => ipcRenderer.invoke('workspace:list-project-templates'),
    'workspace:list-projects': () => ipcRenderer.invoke('workspace:list-projects'),
    'workspace:update-project': (args: UpdateProjectArgs) => ipcRenderer.invoke('workspace:update-project', args),
    'workspace:delete-project': (args: DeleteProjectArgs) => ipcRenderer.invoke('workspace:delete-project', args),
    'workspace:read-project-local-folder': (args: { projectId: string }) =>
      ipcRenderer.invoke('workspace:read-project-local-folder', args),
    'workspace:check-project-local-folder': (args: { path: string }) =>
      ipcRenderer.invoke('workspace:check-project-local-folder', args),
    'workspace:list-nodes': (args: ListNodesArgs) => ipcRenderer.invoke('workspace:list-nodes', args),
    'workspace:list-vfs-nodes': (args: ListVfsNodesArgs) => ipcRenderer.invoke('workspace:list-vfs-nodes', args),
    'workspace:read-vfs-node': (args: ReadVfsNodeArgs) => ipcRenderer.invoke('workspace:read-vfs-node', args),
    'workspace:search-vfs-nodes': (args: SearchVfsNodesArgs) => ipcRenderer.invoke('workspace:search-vfs-nodes', args),
    'workspace:create-folder': (args: CreateFolderArgs) => ipcRenderer.invoke('workspace:create-folder', args),
    'workspace:create-document': (args: CreateDocumentArgs) => ipcRenderer.invoke('workspace:create-document', args),
    'workspace:list-folders': (args: ListFoldersArgs) => ipcRenderer.invoke('workspace:list-folders', args),
    'workspace:delete-node': (args: DeleteNodeArgs) => ipcRenderer.invoke('workspace:delete-node', args),
    'workspace:rename-node': (args: RenameNodeArgs) => ipcRenderer.invoke('workspace:rename-node', args),
    'workspace:duplicate-node': (args: DuplicateNodeArgs) => ipcRenderer.invoke('workspace:duplicate-node', args),
    'workspace:move-node': (args: MoveNodeArgs) => ipcRenderer.invoke('workspace:move-node', args),
    'workspace:inspect-node-transfer': (args: InspectNodeTransferArgs) =>
      ipcRenderer.invoke('workspace:inspect-node-transfer', args),
    'workspace:transfer-node': (args: TransferNodeArgs) => ipcRenderer.invoke('workspace:transfer-node', args),
    'workspace:read-document': (args: ReadDocumentArgs) => ipcRenderer.invoke('workspace:read-document', args),
    'workspace:commit-markdown-revision': (args: MarkdownRevisionRequest) => ipcRenderer.invoke('workspace:commit-markdown-revision', args),
    'workspace:save-document': (args: SaveDocumentArgs) => ipcRenderer.invoke('workspace:save-document', args),
    'workspace:set-pending-revisions-batch': (args: SetPendingRevisionsBatchArgs) =>
      ipcRenderer.invoke('workspace:set-pending-revisions-batch', args),
    'workspace:notify-document-opened': (args: NotifyDocumentOpenedArgs) =>
      ipcRenderer.invoke('workspace:notify-document-opened', args),
    'workspace:get-recent-documents': (args: GetRecentDocumentsArgs) =>
      ipcRenderer.invoke('workspace:get-recent-documents', args),
    'workspace:get-project-char-stats': (args: { projectId: string }) =>
      ipcRenderer.invoke('workspace:get-project-char-stats', args),
    onWorkspaceMutation: (callback: (event: WorkspaceMutationEvent) => void) => {
      const listener = (_event: IpcRendererEvent, payload: WorkspaceMutationEvent) => callback(payload);
      ipcRenderer.on(WORKSPACE_MUTATION_CHANNEL, listener);
      return () => ipcRenderer.removeListener(WORKSPACE_MUTATION_CHANNEL, listener);
    },

    // --- Agents（审阅角色等） ---
    'workspace:list-agents': (args: { type?: string }) => ipcRenderer.invoke('workspace:list-agents', args),
    'workspace:get-agent': (args: { id: string }) => ipcRenderer.invoke('workspace:get-agent', args),
    'workspace:create-agent': (args: { type: string; name: string; systemPrompt: string; knowledge?: string }) =>
      ipcRenderer.invoke('workspace:create-agent', args),
    'workspace:update-agent': (args: { id: string; name?: string; systemPrompt?: string; knowledge?: string }) =>
      ipcRenderer.invoke('workspace:update-agent', args),
    'workspace:delete-agent': (args: { id: string }) => ipcRenderer.invoke('workspace:delete-agent', args),

    // --- AudioBlock ---
    'audio-block:get-all-content': (args: AudioBlockGetAllContentArgs) => ipcRenderer.invoke('audio-block:get-all-content', args),
    'audio-block:update-note': (args: AudioBlockUpdateNoteArgs) => ipcRenderer.invoke('audio-block:update-note', args),
    'audio-block:update-transcript': (args: AudioBlockUpdateTranscriptArgs) =>
      ipcRenderer.invoke('audio-block:update-transcript', args),
    'audio-block:update-summary': (args: AudioBlockUpdateSummaryArgs) => ipcRenderer.invoke('audio-block:update-summary', args),
  };
}
