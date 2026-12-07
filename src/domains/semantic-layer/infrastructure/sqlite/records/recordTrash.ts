import { recordPendingPurge } from './purgeRecords';
import type Database from 'better-sqlite3';
import type { ProjectTrashEntry, ProjectTrashList, ProjectTrashResult } from '@app/schemas';
import { readRecordTrashActors, unknownTrashActor } from '../../../../action-ledger';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';

type Lifecycle = Pick<SqliteSemanticLayer, 'snapshotRecordLifecycle' | 'recordLifecycleAction'>;
/** 调用方已持有写锁；两种入口共用版本、快照和账本的提交边界。 */
export function setRecordTrashState(
  db: Database.Database,
  layer: Lifecycle,
  project: string,
  id: string,
  revision: number,
  action: 'trash' | 'restore'
) {
  db.prepare('UPDATE semantic_records SET deleted_at=? WHERE id=?').run(
    action === 'trash' ? Date.now() : null,
    id
  );
  const next = layer.snapshotRecordLifecycle(id);
  layer.recordLifecycleAction(project, id, action, revision, next);
  return next;
}
export function listTrashedRecords(
  db: Database.Database,
  documents: string,
  { projectId, cursor, limit }: ProjectTrashList
): ProjectTrashEntry[] {
  const rows = db
    .prepare<unknown[], { id: string; parentId: string; deletedAt: number }>(
      `SELECT r.id,r.container_id AS parentId,r.deleted_at AS deletedAt
    FROM semantic_records r JOIN (${documents}) d ON d.id=r.container_id
    WHERE d.project_id=? AND r.deleted_at IS NOT NULL ${cursor ? `AND r.deleted_at<=? AND (r.deleted_at<? OR ?='document' OR r.id>?)` : ''}
    ORDER BY r.deleted_at DESC,r.id LIMIT ?`
    )
    .all(
      projectId,
      ...(cursor ? [cursor.deletedAt, cursor.deletedAt, cursor.kind, cursor.id] : []),
      limit + 1
    );
  const actors = readRecordTrashActors(
    db,
    rows.map(row => row.id)
  );
  return rows.map(row => ({
    ...row,
    kind: 'record',
    name: null,
    isFolder: false,
    deletedBy: actors.get(row.id) ?? unknownTrashActor,
  }));
}
export function restoreTrashedRecord(
  db: Database.Database,
  documents: string,
  layer: () => Lifecycle,
  projectId: string,
  id: string
): ProjectTrashResult {
  const row = db
    .prepare<[string, string], { documentId: string; deletedAt: number | null; revision: number }>(
      `SELECT d.id AS documentId,d.deleted_at AS deletedAt,v.revision
    FROM semantic_records r JOIN (${documents}) d ON d.id=r.container_id JOIN semantic_object_values v ON v.record_id=r.id
    WHERE d.project_id=? AND r.id=? AND r.deleted_at IS NOT NULL`
    )
    .get(projectId, id);
  if (!row) return { kind: 'not_found' };
  if (row.deletedAt !== null) return { kind: 'restore_document_first', documentId: row.documentId };
  if (recordPendingPurge(db, id)) return { kind: 'purge_blocked' };
  setRecordTrashState(db, layer(), projectId, id, row.revision, 'restore');
  return { kind: 'restored', ancestorIds: [], descendantIds: [] };
}
