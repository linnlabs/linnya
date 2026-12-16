import { purgeProjectTrash } from './purgeProjectTrash';
import type Database from 'better-sqlite3';
import type { ProjectTrashRequest, ProjectTrashResult } from '@app/schemas';
import { listTrashedRecords, restoreTrashedRecord, RecordUniqueConflict } from 'src/domains/semantic-layer';
import {
  listTrashedNodes,
  trashDocumentProjection,
} from 'src/features/workspace/recycle-bin/infrastructure/workspaceTrash';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { createHostSemanticLayer } from '../../semantic-schema';
import { mergeTrashPage } from '../functions/mergeTrashPage';

export async function manageProjectTrash(
  db: Database.Database,
  request: ProjectTrashRequest,
  mutationPublisher?: WorkspaceMutationPublisher
): Promise<ProjectTrashResult> {
  if (request.action !== 'restore' && request.action !== 'list')
    return purgeProjectTrash(db, request);
  if (request.action === 'list') {
    if (
      request.cursor &&
      (request.cursor.projectId !== request.projectId ||
        request.cursor.filter !== (request.filter ?? null))
    )
      return { kind: 'invalid_cursor' };
    return db
      .transaction(() =>
        mergeTrashPage(
          [
            ...(request.filter === 'record' ? [] : listTrashedNodes(db, request)),
            ...(request.filter === 'document'
              ? []
              : listTrashedRecords(db, trashDocumentProjection, request)),
          ],
          request
        )
      )
      .deferred();
  }
  if (request.decision?.kind === 'cancel') return { kind: 'cancelled' };
  if (request.item.kind === 'document') {
    return new WorkspaceService(db, { mutationPublisher }).restoreTrashedNode(request);
  }
  try {
    return createWorkspaceWriteTransaction(db, () =>
      restoreTrashedRecord(
        db,
        trashDocumentProjection,
        () => createHostSemanticLayer(db),
        request.projectId,
        request.item.id
      )
    )();
  } catch (error) {
    // 必须先撤回回收标记和快照的修改，才能把冲突作为业务结果交给调用方。
    if (error instanceof RecordUniqueConflict) return { ...error.failure, message: error.message };
    throw error;
  }
}
