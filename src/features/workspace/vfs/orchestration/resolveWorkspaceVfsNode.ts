/**
 * @file resolveWorkspaceVfsNode.ts
 * @description 将 VFS path / inode 解析为统一节点。
 */

import type { WorkspaceVfsNode } from '../definitions/workspaceVfsNode';
import { normalizeVfsPath, splitNormalizedVfsPath } from '../functions/pathSegments';
import {
  buildSystemInodeEntryNode,
  buildSystemRootNode,
  isSystemDocumentNodeType,
  listSystemInodeFiles,
  listSystemRootNodes,
  listSystemViewsNodes,
} from '../functions/systemViewNodes';
import {
  buildSystemInodeEntryFolderId,
  isSystemByInodeFolderId,
  isSystemRootFolderId,
  tryParseSystemInodeEntryFolderId,
  tryParseSystemInodeFileId,
} from '../functions/virtualNodeIds';
import { getWorkspaceVfsNodeRow } from '../persistence/workspaceVfsNodeRows';
import {
  listWorkspaceVfsNodes,
  resolveVisiblePersistedWorkspaceVfsNode,
  type ListWorkspaceVfsNodesParams,
} from './listWorkspaceVfsNodes';

export interface ResolveWorkspaceVfsNodeParams extends ListWorkspaceVfsNodesParams {
  readonly path?: string;
  readonly inode?: string;
  readonly maxVisitedNodes?: number;
}

export type ResolveWorkspaceVfsNodeResult =
  | { readonly ok: true; readonly node: WorkspaceVfsNode }
  | { readonly ok: false; readonly message: string; readonly hint?: string };

function resolveSystemInode(params: ResolveWorkspaceVfsNodeParams, normalizedInode: string): WorkspaceVfsNode | null {
  const projectId = params.projectId.trim();
  if (!projectId) return null;
  const timestamp = Date.now();

  if (isSystemRootFolderId(projectId, normalizedInode)) {
    return buildSystemRootNode(projectId, timestamp);
  }
  const rootChild = listSystemRootNodes(projectId, timestamp).find((node) => node.id === normalizedInode);
  if (rootChild) return rootChild;
  if (isSystemByInodeFolderId(projectId, normalizedInode)) {
    return listSystemViewsNodes(projectId, timestamp).find((node) => node.id === normalizedInode) ?? null;
  }

  const entryNodeId = tryParseSystemInodeEntryFolderId(projectId, normalizedInode);
  if (entryNodeId) {
    const row = getWorkspaceVfsNodeRow(params.db, entryNodeId);
    if (!row || row.project_id !== projectId || !isSystemDocumentNodeType(row.type)) return null;
    return buildSystemInodeEntryNode({ projectId, row });
  }

  const fileParts = tryParseSystemInodeFileId(projectId, normalizedInode);
  if (fileParts) {
    const row = getWorkspaceVfsNodeRow(params.db, fileParts.workspaceNodeId);
    if (!row || row.project_id !== projectId || !isSystemDocumentNodeType(row.type)) return null;
    const parentId = buildSystemInodeEntryFolderId({ projectId, workspaceNodeId: row.id });
    return listSystemInodeFiles({ projectId, parentId, workspaceRow: row })
      .find((node) => node.id === normalizedInode) ?? null;
  }

  return null;
}

async function resolveByPath(params: ResolveWorkspaceVfsNodeParams, pathValue: string): Promise<ResolveWorkspaceVfsNodeResult> {
  let segments: string[];
  try {
    segments = splitNormalizedVfsPath(pathValue);
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Invalid VFS path.',
    };
  }

  if (segments.length === 0) {
    return {
      ok: false,
      message: 'Root path is a directory.',
      hint: 'Use list_files("/") instead.',
    };
  }

  let parentId: string | null = null;
  let current: WorkspaceVfsNode | null = null;
  for (const segment of segments) {
    const children = await listWorkspaceVfsNodes({ ...params, parentId });
    const match = children.find((node) => node.name === segment);
    if (!match) {
      return {
        ok: false,
        message: `Path not found: ${normalizeVfsPath(pathValue)}`,
        hint: parentId ? `Missing segment: ${segment}` : `Missing root item: ${segment}`,
      };
    }
    current = match;
    parentId = match.id;
  }

  if (!current) {
    return {
      ok: false,
      message: `Path not found: ${normalizeVfsPath(pathValue)}`,
    };
  }

  return { ok: true, node: current };
}

async function resolveByInode(params: ResolveWorkspaceVfsNodeParams, inode: string): Promise<ResolveWorkspaceVfsNodeResult> {
  const normalizedInode = inode.trim();
  if (!normalizedInode) {
    return { ok: false, message: 'inode is required.' };
  }

  // 显式持久 inode（workspace:<id>）直接按主键 + 可见祖先链点查，
  // 避免全树 BFS 在大目录中执行 O(N) 次查询或在超过 10,000 节点时误报超限。
  if (normalizedInode.startsWith('workspace:')) {
    const nodeId = normalizedInode.slice('workspace:'.length);
    const node = nodeId
      ? resolveVisiblePersistedWorkspaceVfsNode(params.db, params.projectId, nodeId)
      : null;
    return node
      ? { ok: true, node }
      : { ok: false, message: `Inode not found: ${normalizedInode}` };
  }

  // 虚拟系统节点 ID 以 vfs:workspace: 开头；允许访问系统视图时先走 O(1) 系统解析，避免无效持久点查。
  if (params.includeSystemNodes && normalizedInode.startsWith('vfs:workspace:')) {
    const systemNode = resolveSystemInode(params, normalizedInode);
    if (systemNode) {
      return { ok: true, node: systemNode };
    }
  }

  // 裸持久 ID（node.id === inode）同样走 O(depth) 点查。
  const persistedNode = resolveVisiblePersistedWorkspaceVfsNode(params.db, params.projectId, normalizedInode);
  if (persistedNode) {
    return { ok: true, node: persistedNode };
  }

  return {
    ok: false,
    message: `Inode not found: ${normalizedInode}`,
  };
}

export async function resolveWorkspaceVfsNode(params: ResolveWorkspaceVfsNodeParams): Promise<ResolveWorkspaceVfsNodeResult> {
  if (params.inode) {
    return resolveByInode(params, params.inode);
  }
  if (params.path) {
    return resolveByPath(params, params.path);
  }
  return {
    ok: false,
    message: 'path or inode is required.',
  };
}
