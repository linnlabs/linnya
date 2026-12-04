/**
 * @file listWorkspaceVfsNodes.ts
 * @description 列出逻辑 Workspace 数据库中的项目节点和 system views。
 *
 * 资源库、AI 生成图片和会话附件不属于项目文档命名空间，因此不在这里
 * 合成虚拟节点。它们仍可由各自正式领域按资产/对话产物合同读取。
 */

import { findFormatOwnershipByNodeType } from '../../../../app-hosts/linnya/plugin-registry/formatOwnershipCatalog';
import { WorkspaceNodeRowSchema, type WorkspaceNodeRow, type WorkspaceVfsNode } from '../definitions/workspaceVfsNode';
import type { WorkspaceVfsDatabase } from '../definitions/workspaceVfsDatabase';
export type { WorkspaceVfsDatabase, WorkspaceVfsStatement } from '../definitions/workspaceVfsDatabase';
import { getWorkspaceVfsNodeRow as getNodeById, buildWorkspaceNodePath } from '../persistence/workspaceVfsNodeRows';
import {
  isSystemByInodeFolderId,
  isSystemRootFolderId,
  isSystemViewsFolderId,
  tryParseSystemInodeEntryFolderId,
} from '../functions/virtualNodeIds';
import {
  buildSystemRootNode,
  listSystemByInodeEntries,
  listSystemInodeFiles,
  listSystemRootNodes,
  listSystemViewsNodes,
} from '../functions/systemViewNodes';

export interface WorkspaceVfsNodeTypeAccessPolicy {
  readonly canReadContent: (nodeType: string | null | undefined) => boolean;
  readonly buildDisabledMessage: (nodeType: string, action: string) => string;
}

export const ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES: WorkspaceVfsNodeTypeAccessPolicy = {
  canReadContent: () => true,
  buildDisabledMessage: (nodeType, action) =>
    `当前不能${action} ${nodeType} 类型的 Workspace 节点。`,
};

export interface ListWorkspaceVfsNodesParams {
  readonly db: WorkspaceVfsDatabase;
  readonly projectId: string;
  readonly parentId?: string | null;
  readonly conversationId?: string | null;
  readonly instanceId?: string | null;
  /** @deprecated 资源库 VFS 投影已删除，保留字段仅用于调用方逐步收敛。 */
  readonly generatedImagesDir?: string;
  readonly includeSystemNodes?: boolean;
  readonly nodeTypeAccessPolicy?: WorkspaceVfsNodeTypeAccessPolicy;
}

function normalizeProjectId(projectId: string): string {
  const trimmed = projectId.trim();
  if (!trimmed) throw new Error('projectId is required');
  return trimmed;
}

function deriveWorkspaceNodeDisplayName(row: WorkspaceNodeRow): string | null {
  const ownership = findFormatOwnershipByNodeType(row.type);
  const extension = ownership?.extension;
  if (!extension || !row.name.toLowerCase().endsWith(extension)) return null;
  const withoutExtension = row.name.slice(0, -extension.length).trim();
  // 中文说明：display_name 只服务 UI 展示；VFS name/path 仍保留协议名，避免破坏工具按后缀定位文件。
  return withoutExtension.length > 0 ? withoutExtension : null;
}

function toVfsWorkspaceNode(row: WorkspaceNodeRow, pathValue: string): WorkspaceVfsNode {
  const displayName = deriveWorkspaceNodeDisplayName(row);
  return {
    id: row.id,
    inode: `workspace:${row.id}`,
    path: pathValue,
    project_id: row.project_id,
    parent_id: row.parent_id,
    type: row.type,
    name: row.name,
    ...(displayName ? { display_name: displayName } : {}),
    icon: row.icon,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    last_opened_at: row.last_opened_at,
    access_count: row.access_count,
    is_virtual: false,
    source: 'workspace_node',
  };
}

function getChildRows(
  db: WorkspaceVfsDatabase,
  projectId: string,
  parentId: string | null
): WorkspaceNodeRow[] {
  const query =
    parentId === null
      ? `
      SELECT * FROM workspace_nodes
      WHERE parent_id IS NULL AND project_id = ? AND deleted_at IS NULL
      ORDER BY type DESC, name ASC
    `
      : `
      SELECT * FROM workspace_nodes
      WHERE parent_id = ? AND project_id = ? AND deleted_at IS NULL
      ORDER BY type DESC, name ASC
    `;
  return WorkspaceNodeRowSchema.array().parse(parentId === null
    ? db.prepare(query).all(projectId)
    : db.prepare(query).all(parentId, projectId));
}

export interface WorkspaceNodeIdentity {
  readonly id: string;
  readonly projectId: string | null;
  readonly parentId: string | null;
  readonly type: string;
  /** 展示名：去掉文档类型后缀，与 VFS display_name 一致。 */
  readonly title: string;
  readonly deleted: boolean;
}

/**
 * 改动记录需要已删除文档的名字。只给身份与展示名，不给路径；已删除节点不能借此打开或读取。
 */
export function readWorkspaceNodeIdentityIncludingDeleted(
  db: WorkspaceVfsDatabase,
  nodeId: string
): WorkspaceNodeIdentity | null {
  const row = db.prepare('SELECT * FROM workspace_nodes WHERE id = ?').get(nodeId) as WorkspaceNodeRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    type: row.type,
    title: deriveWorkspaceNodeDisplayName(row) ?? row.name,
    deleted: row.deleted_at !== null,
  };
}

export interface WorkspaceProjectDocument {
  readonly id: string;
  readonly type: string;
  /** 展示名：去掉文档类型后缀，与 VFS display_name 一致。 */
  readonly title: string;
  readonly parentId: string | null;
  /** 从项目根到所在文件夹的文件夹名；在根目录时为空数组。 */
  readonly location: readonly string[];
  readonly createdAt: number;
  /** 节点时间：正文提交、改名、移动都会更新；打开文档不更新。 */
  readonly updatedAt: number;
}

export interface WorkspaceProjectDocumentList {
  readonly documents: readonly WorkspaceProjectDocument[];
  readonly folderCount: number;
}

/**
 * 一次查询列出项目里全部可见文档（非文件夹节点）及其所在位置。只从项目根出发连接父子：
 * 父节点已删除的残留节点不出现，与逐级列目录看到的一致。
 */
export function listWorkspaceProjectDocuments(
  db: WorkspaceVfsDatabase,
  projectIdInput: string
): WorkspaceProjectDocumentList {
  const projectId = normalizeProjectId(projectIdInput);
  const rows = db.prepare(`
    SELECT * FROM workspace_nodes WHERE project_id = ? AND deleted_at IS NULL
    ORDER BY type DESC, name ASC
  `).all(projectId) as WorkspaceNodeRow[];
  const childrenByParent = new Map<string | null, WorkspaceNodeRow[]>();
  for (const row of rows) {
    const siblings = childrenByParent.get(row.parent_id) ?? [];
    siblings.push(row);
    childrenByParent.set(row.parent_id, siblings);
  }
  const documents: WorkspaceProjectDocument[] = [];
  let folderCount = 0;
  const pending: { readonly parentId: string | null; readonly location: readonly string[] }[] = [
    { parentId: null, location: [] },
  ];
  for (let next = pending.pop(); next; next = pending.pop()) {
    for (const row of childrenByParent.get(next.parentId) ?? []) {
      const title = deriveWorkspaceNodeDisplayName(row) ?? row.name;
      if (row.type === 'folder') {
        folderCount += 1;
        pending.push({ parentId: row.id, location: [...next.location, title] });
        continue;
      }
      documents.push({
        id: row.id,
        type: row.type,
        title,
        parentId: row.parent_id,
        location: next.location,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }
  }
  return { documents, folderCount };
}

/** 同步 owner 事务内读取刚提交的节点身份；不遍历系统虚拟视图。 */
export function readPersistedWorkspaceVfsNode(
  db: WorkspaceVfsDatabase,
  nodeId: string
): WorkspaceVfsNode | null {
  const row = getNodeById(db, nodeId);
  return row
    ? toVfsWorkspaceNode(row, buildWorkspaceNodePath(db, row))
    : null;
}

/**
 * 按项目与完整可见祖先链直接点查持久节点（O(depth) 次主键查询）。
 * 与逐级列目录的可见性严格等价：节点自身及全部祖先都必须属于同一项目、未删除、无环且祖先均为 folder。
 */
export function resolveVisiblePersistedWorkspaceVfsNode(
  db: WorkspaceVfsDatabase,
  projectIdInput: string,
  nodeId: string,
): WorkspaceVfsNode | null {
  const projectId = normalizeProjectId(projectIdInput);
  const row = getNodeById(db, nodeId);
  if (!row || row.project_id !== projectId) return null;

  const segments = [row.name];
  const visited = new Set<string>([row.id]);
  let parentId = row.parent_id;
  while (parentId !== null) {
    if (visited.has(parentId)) return null;
    visited.add(parentId);
    const parent = getNodeById(db, parentId);
    if (!parent || parent.project_id !== projectId || parent.type !== 'folder') {
      return null;
    }
    segments.unshift(parent.name);
    parentId = parent.parent_id;
  }

  return toVfsWorkspaceNode(row, `/${segments.join('/')}`);
}

export async function listWorkspaceVfsNodes(
  params: ListWorkspaceVfsNodesParams
): Promise<WorkspaceVfsNode[]> {
  const projectId = normalizeProjectId(params.projectId);
  const parentId = params.parentId ?? null;
  const timestamp = Date.now();

  if (parentId === null) {
    const rootNodes = getChildRows(params.db, projectId, null)
      .map(row => toVfsWorkspaceNode(row, `/${row.name}`));
    if (!params.includeSystemNodes) return rootNodes;
    return [...rootNodes, buildSystemRootNode(projectId, timestamp)];
  }

  if (isSystemRootFolderId(projectId, parentId)) {
    return listSystemRootNodes(projectId, timestamp);
  }
  if (isSystemViewsFolderId(projectId, parentId)) {
    return listSystemViewsNodes(projectId, timestamp);
  }
  if (isSystemByInodeFolderId(projectId, parentId)) {
    return listSystemByInodeEntries({ db: params.db, projectId });
  }

  const systemEntryWorkspaceNodeId = tryParseSystemInodeEntryFolderId(projectId, parentId);
  if (systemEntryWorkspaceNodeId) {
    const workspaceRow = getNodeById(params.db, systemEntryWorkspaceNodeId);
    if (!workspaceRow) return [];
    return listSystemInodeFiles({ projectId, parentId, workspaceRow });
  }

  const childRows = getChildRows(params.db, projectId, parentId);
  if (childRows.length === 0) return [];
  // 同目录所有子项共享同一父链；父路径只求一次，避免对 N 个同级节点重复回溯祖先。
  const parentRow = getNodeById(params.db, parentId);
  const parentPrefix = parentRow ? buildWorkspaceNodePath(params.db, parentRow) : '';
  return childRows.map(row =>
    toVfsWorkspaceNode(row, parentPrefix ? `${parentPrefix}/${row.name}` : `/${row.name}`),
  );
}
