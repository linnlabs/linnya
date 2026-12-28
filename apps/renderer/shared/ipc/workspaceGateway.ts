import {
  MarkdownPendingRevisionSchema,
  MarkdownRevisionSnapshotSchema,
  MarkdownRootEditResultSchema,
  type MarkdownRootEdit,
  type MarkdownRootEditResult,
  WorkspaceNodeTransferResultSchema,
  type MarkdownPendingRevisionDTO,
  type MarkdownRevisionSubmission,
  type MarkdownRevisionSnapshot,
  type OperationResult,
  type WorkspaceNodeTransferRequest,
  type WorkspaceNodeTransferResult,
} from '@app/schemas';
import { z, type ZodType } from 'zod';
import type { CitationHydrationData } from '@/shared/utils/citationHydration';
import { createPreloadOperationClient } from './createIpcClient';

/**
 * Pending Revision 记录（前端友好格式）
 * 对应后端 PendingRevision 但字段名使用 camelCase
 */
export type PendingRevisionDTO = MarkdownPendingRevisionDTO;

// 保留 VFS 插件投影的扩展字段，正文由各文档类型自己接纳。
const recentDocument = z.looseObject({
  id: z.string(),
  name: z.string(),
  project_id: z.string().nullable(),
  parent_id: z.string().nullable(),
  project_name: z.string().nullable(),
  last_opened_at: z.number().nullable(),
  updated_at: z.number(),
  access_count: z.number(),
  type: z.string(),
});
const node = recentDocument.omit({ project_name: true }).extend({
  inode: z.string().optional(),
  path: z.string().optional(),
  icon: z.string().nullable(),
  display_name: z.string().optional(),
  created_at: z.number(),
  deleted_at: z.number().nullable(),
  is_virtual: z.boolean().optional(),
  source: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});
const vfsFailure = z.looseObject({
  ok: z.literal(false), error_code: z.string(), message: z.string(), hint: z.string().optional(),
});
const vfsRead = z.discriminatedUnion('ok', [
  z.looseObject({
    ok: z.literal(true), node, contentType: z.string(), text: z.string(), truncated: z.boolean(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  vfsFailure,
]);
const vfsMatch = z.looseObject({ node, line: z.number(), column: z.number(), preview: z.string() });
const vfsSearch = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true), matches: z.array(vfsMatch), truncated: z.boolean() }),
  vfsFailure,
]);
/**
 * 最近访问文档摘要（工作区数据库原始字段）
 */
export interface RecentDocumentDTO {
  id: string;
  name: string;
  project_id: string | null;
  parent_id: string | null;
  project_name: string | null;
  last_opened_at: number | null;
  updated_at: number;
  access_count: number;
  type: string;
}

export interface WorkspaceNodeDTO {
  id: string;
  inode?: string;
  path?: string;
  project_id: string | null;
  parent_id: string | null;
  type: string;
  name: string;
  display_name?: string;
  icon: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  last_opened_at: number | null;
  access_count: number;
  is_virtual?: boolean;
  source?: string;
  payload?: Record<string, unknown>;
}

export type WorkspaceVfsReadDTO =
  | {
      ok: true;
      node: WorkspaceNodeDTO;
      contentType: string;
      text: string;
      truncated: boolean;
      metadata?: Record<string, unknown>;
    }
  | {
      ok: false;
      error_code: string;
      message: string;
      hint?: string;
    };

export interface WorkspaceVfsSearchMatchDTO {
  node: WorkspaceNodeDTO;
  line: number;
  column: number;
  preview: string;
}

export type WorkspaceVfsSearchDTO =
  | {
      ok: true;
      matches: WorkspaceVfsSearchMatchDTO[];
      truncated: boolean;
    }
  | {
      ok: false;
      error_code: string;
      message: string;
      hint?: string;
    };

export interface ProseMirrorJsonNodeDTO {
  type: string;
  attrs?: Record<string, unknown>;
  content?: ProseMirrorJsonNodeDTO[];
  text?: string;
  marks?: Array<{
    type: string;
    attrs?: Record<string, unknown>;
  }>;
}

export interface MarkdownDocJsonDTO extends ProseMirrorJsonNodeDTO {
  type: 'doc';
  content: ProseMirrorJsonNodeDTO[];
}

export type { OperationResult } from '@app/schemas';

export interface CreateWorkspaceDocumentArgs {
  projectId: string;
  name: string;
  parentId?: string | null;
  type?: string;
  /** 初始正文（Markdown 文本），宿主与节点同一事务落库；只有 Markdown 文档接受。 */
  markdown?: string;
  /** 初始正文里 `[@ref]` 的来源快照，落库时变成正式引用。只供宿主自己使用，不进插件合同。 */
  citationHydration?: Readonly<Record<string, CitationHydrationData>>;
  /** 初始正文是哪段对话里的回答，决定图片来源和不合格内容的处理。只供宿主自己使用，不进插件合同。 */
  answerConversationId?: string;
  /** 同名时自动加序号（缺省）或直接报重名。 */
  nameConflict?: 'rename' | 'reject';
}

export interface WorkspaceFolderListDTO {
  folders: { id: string; name: string; parentId: string | null }[];
  documentParentId: string | null;
}

/**
 * 新的工作区 IPC 网关接口
 * 命名与 src/electron-main/ipc/handlers/workspace-ipc.ts 中的 handle 名称对应
 */
export interface IWorkspaceGateway {
  // 节点管理 (文件树)
  'list-nodes'(args: { projectId: string; parentId?: string | null }): Promise<OperationResult<WorkspaceNodeDTO[]>>;
  'list-vfs-nodes'(args: {
    projectId: string;
    parentId?: string | null;
    conversationId?: string | null;
    instanceId?: string | null;
    includeSystemNodes?: boolean;
  }): Promise<OperationResult<WorkspaceNodeDTO[]>>;
  'read-vfs-node'(args: {
    projectId: string;
    path?: string;
    inode?: string;
    conversationId?: string | null;
    instanceId?: string | null;
    maxChars?: number;
  }): Promise<OperationResult<WorkspaceVfsReadDTO>>;
  'search-vfs-nodes'(args: {
    projectId: string;
    pattern: string;
    path?: string;
    inode?: string;
    conversationId?: string | null;
    instanceId?: string | null;
    maxResults?: number;
  }): Promise<OperationResult<WorkspaceVfsSearchDTO>>;
  'create-folder'(args: { projectId: string; name: string; parentId?: string | null }): Promise<OperationResult<{ folderId: string }>>;
  'create-document'(args: CreateWorkspaceDocumentArgs): Promise<OperationResult<{ documentId: string }>>;
  'list-folders'(args: { projectId: string; documentId: string }): Promise<OperationResult<WorkspaceFolderListDTO>>;
  'delete-node'(args: { nodeId: string }): Promise<OperationResult<{ deletedNodeIds: string[] }>>;
  'rename-node'(args: { nodeId: string; newName: string }): Promise<OperationResult<void>>;
  'duplicate-node'(args: { nodeId: string }): Promise<OperationResult<{ nodeId: string }>>;
  'move-node'(args: { nodeId: string; newParentId?: string | null }): Promise<OperationResult<void>>;
  'inspect-node-transfer'(args: WorkspaceNodeTransferRequest): Promise<OperationResult<WorkspaceNodeTransferResult>>;
  'transfer-node'(args: WorkspaceNodeTransferRequest): Promise<OperationResult<WorkspaceNodeTransferResult>>;
  'notify-document-opened'(args: { documentId: string }): Promise<OperationResult<void>>;
  'get-recent-documents'(args?: {
    limit?: number;
    projectId?: string | null;
  }): Promise<OperationResult<RecentDocumentDTO[]>>;
  'get-project-char-stats'(args: { projectId: string }): Promise<OperationResult<{ projectId: string; charCount: number }>>;

  // 文档操作
  'read-document'(args: { documentId: string; acceptJsonBytes?: true }): Promise<OperationResult<{ content: unknown; pendingRevisions: PendingRevisionDTO[]; versionNumber?: number }>>;
  commitMarkdownRootEdit(args: MarkdownRootEdit): Promise<OperationResult<MarkdownRootEditResult>>;
  'commit-markdown-revision'(args: MarkdownRevisionSubmission): Promise<OperationResult<MarkdownRevisionSnapshot>>;
  'save-document'(args: { documentId: string; content: unknown }): Promise<OperationResult<void>>;

  // Pending Revisions（AI 修订意图）操作
  'set-pending-revisions-batch'(args: {
    documentId: string;
    revisions: Array<{
      blockId: string;
      newMarkdown: string;
      source?: 'ai' | 'user' | 'tool';
      meta?: Record<string, unknown>;
    }>;
  }): Promise<OperationResult<{ writtenCount: number; totalRequested: number; errors: string[] }>>;
}


const invoke = createPreloadOperationClient('WorkspaceGateway', 'workspace');

function operation<K extends keyof IWorkspaceGateway, Data>(channel: K, data: ZodType<Data>) {
  return invoke<Parameters<IWorkspaceGateway[K]>, Data>(channel, data);
}

// 保留原对象回执和扩展值。UTF-8 快照解码失败沿用同一操作失败入口，正文仍由编辑器按 schema 读取。
function decodeDocumentSnapshot(data: unknown): unknown {
  if (!ArrayBuffer.isView(data)) return data;
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}
const documentSnapshot = z.preprocess(decodeDocumentSnapshot, z.looseObject({
  content: z.unknown(),
  pendingRevisions: z.array(MarkdownPendingRevisionSchema),
  versionNumber: z.number().optional(),
}));

const getRecentDocuments = operation('get-recent-documents', z.array(recentDocument));

export const workspaceGateway: IWorkspaceGateway = {
  'list-nodes': operation('list-nodes', z.array(node)),
  'list-vfs-nodes': operation('list-vfs-nodes', z.array(node)),
  'read-vfs-node': operation('read-vfs-node', vfsRead),
  'search-vfs-nodes': operation('search-vfs-nodes', vfsSearch),
  'create-folder': operation('create-folder', z.looseObject({ folderId: z.string() })),
  'create-document': operation('create-document', z.looseObject({ documentId: z.string() })),
  'list-folders': operation('list-folders', z.looseObject({
    folders: z.array(z.looseObject({ id: z.string(), name: z.string(), parentId: z.string().nullable() })),
    documentParentId: z.string().nullable(),
  })),
  'delete-node': operation('delete-node', z.looseObject({ deletedNodeIds: z.array(z.string()) })),
  'rename-node': operation('rename-node', z.void().optional()),
  'duplicate-node': operation('duplicate-node', z.looseObject({ nodeId: z.string() })),
  'move-node': operation('move-node', z.void().optional()),
  'inspect-node-transfer': operation('inspect-node-transfer', WorkspaceNodeTransferResultSchema),
  'transfer-node': operation('transfer-node', WorkspaceNodeTransferResultSchema),
  'notify-document-opened': operation('notify-document-opened', z.void().optional()),
  'get-recent-documents': (args = {}) => getRecentDocuments(args),
  'get-project-char-stats': operation('get-project-char-stats', z.looseObject({
    projectId: z.string(), charCount: z.number(),
  })),
  'read-document': operation('read-document', documentSnapshot),
  commitMarkdownRootEdit: invoke<[MarkdownRootEdit], MarkdownRootEditResult>('commit-markdown-revision', MarkdownRootEditResultSchema),
  'commit-markdown-revision': operation('commit-markdown-revision', z.preprocess(decodeDocumentSnapshot, MarkdownRevisionSnapshotSchema)),
  'save-document': operation('save-document', z.void().optional()),
  'set-pending-revisions-batch': operation('set-pending-revisions-batch', z.looseObject({
    writtenCount: z.number(), totalRequested: z.number(), errors: z.array(z.string()),
  })),
};
