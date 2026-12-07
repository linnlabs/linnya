import type Database from 'better-sqlite3';
import { generateNKeysBetween } from 'fractional-indexing';
import { randomUUID } from 'node:crypto';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { SemanticLayerError } from '../../../definitions/semanticLayer';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { nextRecordPosition } from '../../../features/records/functions/nextRecordPosition';
import { recordSemanticObjectVersion } from '../semanticObjectStorage';

export function canReadContainer(access: RecordContainerAccess, projectId: string, containerId: string): boolean {
  const node = access.documents.read(containerId);
  return !!node && node.projectId === projectId && node.deletedAt === null && access.acceptsRecords(node.nodeType);
}

/** 按 (位置, ID) 保留同键记录的次序，回收行也要保住原来的插入位置。调用方持有写锁。 */
function compactPositions(db: Database.Database, containerId: string): void {
  const rows = db.prepare<[string], { id: string }>(`SELECT id FROM semantic_records
    WHERE container_id = ? ORDER BY position_key, id`).all(containerId);
  const keys = generateNKeysBetween(null, null, rows.length);
  const update = db.prepare('UPDATE semantic_records SET position_key = ? WHERE id = ? AND position_key <> ?');
  rows.forEach(({ id }, index) => update.run(keys[index], id, keys[index]));
}

export function createRecordPositions(db: Database.Database, projectId: string, access: RecordContainerAccess) {
  const assertContainer = (id: string) => {
    if (!canReadContainer(access, projectId, id)) throw new SemanticLayerError('object_not_found', '记录容器不可用');
  };
  const advanceOrder = db.prepare('UPDATE semantic_record_containers SET order_revision = order_revision + 1 WHERE id = ?');
  const last = db.prepare<[string], { position_key: string }>(`SELECT position_key FROM semantic_records
    WHERE container_id = ? AND deleted_at IS NULL ORDER BY position_key DESC, id DESC LIMIT 1`);
  const read = db.prepare<[string], { container_id: string; revision: number; deleted_at: number | null; position_key: string }>(`
    SELECT r.container_id, r.deleted_at, r.position_key, v.revision FROM semantic_records r
    JOIN semantic_object_values v ON v.object_kind = 'record' AND v.object_id = r.id WHERE r.id = ?`);

  function afterPosition(containerId: string, key: string): void {
    if (key.length > 64) compactPositions(db, containerId);
    advanceOrder.run(containerId);
  }
  return {
    create: createWorkspaceWriteTransaction(db, (containerId: string, positionKey?: string) => {
      assertContainer(containerId);
      if (positionKey === '') throw new SemanticLayerError('invalid_value', '记录位置不能为空');
      db.prepare('INSERT INTO semantic_record_containers (id) VALUES (?) ON CONFLICT DO NOTHING').run(containerId);
      const key = positionKey ?? nextRecordPosition(last.get(containerId)?.position_key ?? null);
      const id = randomUUID();
      db.prepare('INSERT INTO semantic_records (id, container_id, position_key) VALUES (?, ?, ?)').run(id, containerId, key);
      recordSemanticObjectVersion(db, { kind: 'record', id, revision: 1, tagIds: [], valuesJson: '{}', at: Date.now() });
      if (key.length > 64) afterPosition(containerId, key);
      return { id, revision: 1 };
    }),
    move: createWorkspaceWriteTransaction(db, (id: string, expectedRevision: number, key: string) => {
      const row = read.get(id);
      if (!row || row.deleted_at !== null) throw new SemanticLayerError('object_not_found', '记录不可用');
      assertContainer(row.container_id);
      if (row.revision !== expectedRevision) throw new SemanticLayerError('revision_conflict', '记录已被修改', { currentRevision: row.revision });
      if (!key) throw new SemanticLayerError('invalid_value', '记录位置不能为空');
      if (key !== row.position_key) {
        db.prepare('UPDATE semantic_records SET position_key = ? WHERE id = ?').run(key, id);
        afterPosition(row.container_id, key);
      }
      return { id, revision: row.revision };
    }),
  };
}
