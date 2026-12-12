import type Database from 'better-sqlite3';
import type { DocumentDiffTargetNode } from 'src/domains/document-history';
import {
  ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
  resolveWorkspaceVfsNode,
} from 'src/features/workspace/vfs';

/** 版本命令共用定位规则，虚拟视图与文件夹不能充当版本所属文档。 */
export async function resolveWorkspaceHistoryDocument(
  db: Database.Database, projectId: string, documentPath: string,
): Promise<DocumentDiffTargetNode | null> {
  const locator = documentPath.startsWith('workspace:/') ? documentPath.slice('workspace:'.length) : documentPath;
  if (!locator.startsWith('/') && !locator.startsWith('workspace:')) return null;
  const resolved = await resolveWorkspaceVfsNode({
    db,
    projectId,
    ...(locator.startsWith('/') ? { path: locator } : { inode: locator }),
    nodeTypeAccessPolicy: ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
  });
  if (!resolved.ok) return null;
  const { node } = resolved;
  if (node.type === 'folder' || node.is_virtual || node.source !== 'workspace_node' || node.project_id !== projectId || node.deleted_at !== null) {
    return null;
  }
  return {
    id: node.id,
    projectId: node.project_id,
    docType: node.type,
    documentPath: node.path.startsWith('workspace:') ? node.path : `workspace:${node.path}`,
    deletedAt: node.deleted_at,
  };
}
