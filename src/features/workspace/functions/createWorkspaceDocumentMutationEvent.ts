import { v4 as uuidv4 } from 'uuid';
import type {
  WorkspaceCommentsUpdatedEvent,
  WorkspaceDocumentMutationKind,
  WorkspaceDocumentUpdatedEvent,
  WorkspaceMutationSource,
} from '@app/schemas';

export interface WorkspaceMutationDocumentSnapshot {
  readonly id: string;
  readonly project_id: string | null;
  readonly type: string;
}

export function createWorkspaceDocumentUpdatedEvent(params: {
  readonly node: WorkspaceMutationDocumentSnapshot;
  readonly mutationKind: WorkspaceDocumentMutationKind;
  readonly versionNumber?: number;
  readonly source?: WorkspaceMutationSource;
}): WorkspaceDocumentUpdatedEvent {
  return {
    type: 'workspace.document.updated',
    mutationId: uuidv4(),
    projectId: params.node.project_id,
    documentId: params.node.id,
    nodeType: params.node.type,
    mutationKind: params.mutationKind,
    ...(params.versionNumber !== undefined ? { versionNumber: params.versionNumber } : {}),
    ...(params.source ? { source: params.source } : {}),
  };
}

/** 共用评论表的改动通知；评论存在正文里的文档类型发正文更新事件。 */
export function createWorkspaceCommentsUpdatedEvent(node: WorkspaceMutationDocumentSnapshot): WorkspaceCommentsUpdatedEvent {
  return {
    type: 'workspace.comments.updated',
    mutationId: uuidv4(),
    projectId: node.project_id,
    documentId: node.id,
    nodeType: node.type,
  };
}
