import type Database from 'better-sqlite3';
import { z } from 'zod';
import { SemanticLayerError } from '../../../definitions/semanticLayer';
import { readRecordCreations } from '../../../../action-ledger';
import { recordSemanticObjectVersion } from '../semanticObjectStorage';
import { readSemanticValueRows } from './referenceValues';

const tagIds = z.array(z.string());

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
 * 初建编号列时连同已回收的行一起编号，恢复行时无需再分配。快照按页读取，保留引用与领取状态。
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
  const container = db
    .prepare<
      [string],
      { container_id: string }
    >('SELECT container_id FROM semantic_record_container_tags WHERE tag_id=?')
    .get(tagId);
  if (!container) throw new SemanticLayerError('invalid_definition', '自动编号需要容器的专属标签');
  const existing = db
    .prepare<[string], { id: string; first_at: number }>(
      `
    SELECT r.id, (SELECT recorded_at FROM semantic_published_versions WHERE object_kind='record'
      AND object_id=r.id ORDER BY revision LIMIT 1) AS first_at FROM semantic_records r WHERE container_id=?
      ORDER BY r.position_key,r.id
  `
    )
    .all(container.container_id);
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
  ).run(fieldId, container.container_id, rows.length);
  const page = db.prepare<
    [string],
    { id: string; revision: number; tags: string; property_values: string }
  >(`
    SELECT v.object_id AS id,v.revision,json(v.property_values) AS property_values,
      (SELECT json_group_array(tag_id ORDER BY created_at,tag_id) FROM semantic_object_tags
        WHERE object_kind='record' AND object_id=v.object_id) AS tags
    FROM json_each(?) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value ORDER BY p.key
  `);
  for (let offset = 0; offset < rows.length; offset += 500) {
    const values = readSemanticValueRows(
      db,
      'record',
      page.all(JSON.stringify(rows.slice(offset, offset + 500).map(row => row.id)))
    );
    for (const [index, { row, values: previous }] of values.entries()) {
      recordSemanticObjectVersion(db, {
        kind: 'record',
        id: row.id,
        revision: row.revision + 1,
        tagIds: tagIds.parse(JSON.parse(row.tags)),
        values: { ...previous, [fieldId]: offset + index + 1 },
        previous,
        at,
      });
    }
  }
}
