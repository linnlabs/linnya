/**
 * @file virtualNodeIds.ts
 * @description Workspace Path Layer 虚拟节点 ID 规则。
 */

const VFS_ID_PREFIX = 'vfs:workspace';

export function buildSystemRootFolderId(projectId: string): string {
  return `${VFS_ID_PREFIX}:${encodeURIComponent(projectId)}:system`;
}

export function buildSystemViewsFolderId(projectId: string): string {
  return `${buildSystemRootFolderId(projectId)}:views`;
}

export function buildSystemByInodeFolderId(projectId: string): string {
  return `${buildSystemViewsFolderId(projectId)}:by-inode`;
}

export function buildSystemProtocolFileId(projectId: string): string {
  return `${buildSystemRootFolderId(projectId)}:protocol`;
}

export function buildSystemInodeEntryFolderId(params: {
  projectId: string;
  workspaceNodeId: string;
}): string {
  return `${buildSystemByInodeFolderId(params.projectId)}:entry:${encodeURIComponent(params.workspaceNodeId)}`;
}

export function buildSystemInodeFileId(params: {
  projectId: string;
  workspaceNodeId: string;
  viewKind: string;
}): string {
  return `${buildSystemInodeEntryFolderId(params)}:file:${encodeURIComponent(params.viewKind)}`;
}

export function isSystemRootFolderId(projectId: string, nodeId: string): boolean {
  return nodeId === buildSystemRootFolderId(projectId);
}

export function isSystemViewsFolderId(projectId: string, nodeId: string): boolean {
  return nodeId === buildSystemViewsFolderId(projectId);
}

export function isSystemByInodeFolderId(projectId: string, nodeId: string): boolean {
  return nodeId === buildSystemByInodeFolderId(projectId);
}

function safeDecodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function tryParseSystemInodeEntryFolderId(projectId: string, nodeId: string): string | null {
  const prefix = `${buildSystemByInodeFolderId(projectId)}:entry:`;
  if (!nodeId.startsWith(prefix)) return null;
  const remainder = nodeId.slice(prefix.length);
  if (!remainder || remainder.includes(':')) return null;
  return safeDecodeSegment(remainder);
}

export function tryParseSystemInodeFileId(
  projectId: string,
  nodeId: string,
): { readonly workspaceNodeId: string; readonly viewKind: string } | null {
  const prefix = `${buildSystemByInodeFolderId(projectId)}:entry:`;
  if (!nodeId.startsWith(prefix)) return null;
  const remainder = nodeId.slice(prefix.length);
  const separator = ':file:';
  const separatorIndex = remainder.indexOf(separator);
  if (separatorIndex <= 0) return null;
  const rawNodeId = remainder.slice(0, separatorIndex);
  const rawViewKind = remainder.slice(separatorIndex + separator.length);
  if (!rawViewKind || rawNodeId.includes(':') || rawViewKind.includes(':')) return null;
  const workspaceNodeId = safeDecodeSegment(rawNodeId);
  const viewKind = safeDecodeSegment(rawViewKind);
  if (!workspaceNodeId || !viewKind) return null;
  return { workspaceNodeId, viewKind };
}
