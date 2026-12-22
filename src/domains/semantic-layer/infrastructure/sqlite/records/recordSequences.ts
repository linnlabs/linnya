import type Database from 'better-sqlite3';
import { readRecordCreations } from '../../../../action-ledger';
import { backfillGeneratedField, requireRecordContainer } from './recordGeneratedFields';

/** 新行与号码一起提交。软删除列仍保留水位和值，使撤回删列后期间新增的行也有号。 */
export function allocateRecordNumbers(
  db: Database.Database,
  container: string
): Record<string, number> {
  const rows = db
    .prepare<
      [string],
      { field_id: string; last_number: number }
    >('UPDATE semantic_record_sequences SET last_number=last_number+1 WHERE container_id=? RETURNING field_id,last_number')
    .all(container);
  return Object.fromEntries(rows.map(row => [row.field_id, row.last_number]));
}

/**
 * 初建编号列时连同已回收的行一起编号，恢复行时无需再分配。
 * 新建编号列按记录创建先后编号；复制编号列（order 为 position）按表里的手动行序从 1 重编，
 * 副本是一列新的编号，不照抄原号码（原列可能有永久删除留下的空号）。
 */
export function initializeRecordSequence(
  db: Database.Database,
  tagId: string,
  fieldId: string,
  at: number,
  order: 'created' | 'position' = 'created'
) {
  const container = requireRecordContainer(db, tagId);
  const existing = db
    .prepare<[string], { id: string; first_at: number }>(
      `
    SELECT r.id, (SELECT recorded_at FROM semantic_published_versions WHERE object_kind='record'
      AND object_id=r.id ORDER BY revision LIMIT 1) AS first_at FROM semantic_records r WHERE container_id=?
      ORDER BY r.position_key,r.id
  `
    )
    .all(container);
  const created = order === 'created' ? readRecordCreations(db, existing.map(row => row.id)) : null;
  const rows = existing.map((row, position) => {
    const birth = created?.get(row.id);
    return created
      ? { id: row.id, at: birth?.at ?? row.first_at, order: birth?.order ?? 0 }
      : { id: row.id, at: 0, order: position };
  });
  rows.sort((a, b) => a.at - b.at || a.order - b.order || a.id.localeCompare(b.id));
  db.prepare(
    'INSERT INTO semantic_record_sequences(field_id,container_id,last_number) VALUES(?,?,?)'
  ).run(fieldId, container, rows.length);
  backfillGeneratedField(db, fieldId, rows.map(row => row.id), at, (page, offset) =>
    new Map(page.map((id, index) => [id, offset + index + 1])));
}
