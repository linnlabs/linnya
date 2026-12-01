export { invalidateWorkspaceVfsSearchIndexNodes } from './orchestration/invalidateWorkspaceVfsSearchIndexNodes';
export {
  ALLOW_ALL_WORKSPACE_VFS_NODE_TYPES,
  listWorkspaceProjectDocuments,
  readPersistedWorkspaceVfsNode,
  readWorkspaceNodeIdentityIncludingDeleted,
  type WorkspaceNodeIdentity,
  type WorkspaceProjectDocument,
  type WorkspaceProjectDocumentList,
} from './orchestration/listWorkspaceVfsNodes';
export { readWorkspaceVfsNode } from './orchestration/readWorkspaceVfsNode';
export { resolveWorkspaceVfsNode } from './orchestration/resolveWorkspaceVfsNode';
export { splitNormalizedVfsPath } from './functions/pathSegments';
export type { WorkspaceVfsReadResult } from './definitions/workspaceVfsRead';
export type { WorkspaceVfsStatement } from './orchestration/listWorkspaceVfsNodes';
export type { WorkspaceVfsDatabase } from './definitions/workspaceVfsDatabase';
