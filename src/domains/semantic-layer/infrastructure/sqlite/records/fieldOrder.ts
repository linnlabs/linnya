import type Database from 'better-sqlite3';
import type { SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { registerSemanticFold } from '../../../features/query/orchestration/runSemanticQuery';

export interface RecordField { value_type: string; options_json: string }
export function recordFieldVisible(rowId: string): string {
  return `EXISTS (SELECT 1 FROM semantic_object_tags t JOIN semantic_tag_fields f ON f.tag_id=t.tag_id
    JOIN semantic_tags tag ON tag.id=t.tag_id AND tag.deleted_at IS NULL
    WHERE t.object_kind='record' AND t.object_id=${rowId} AND f.property_id=?)`;
}

export function scalarKey(type: string, expression: string): string {
  if (type === 'datetime') return `semantic_instant_ms(${expression})`;
  if (type === 'text' || type === 'url') return `semantic_fold(${expression})`;
  return expression;
}

interface OrderMark {
  container: string; field: string; data: number; definition: number; ordering: number;
}

/** 每个连接只物化正在排序的一列，含空值。TEMP 写入不占工作区写锁，连接关闭即释放。
 *  索引和对应水位同事务更新，即使外层是一次最后回滚的写入预览，也不会沿用错误的排序结果。 */
export function prepareFieldOrder(db: Database.Database, containerId: string, fieldId: string, field: RecordField,
  version: SemanticRecordWindowVersion): void {
  registerSemanticFold(db);
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS semantic_window_order (
      id TEXT PRIMARY KEY NOT NULL, container_id TEXT NOT NULL, deleted_at INTEGER, sort_value,
      missing INTEGER GENERATED ALWAYS AS (sort_value IS NULL) VIRTUAL) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS temp.semantic_window_asc ON semantic_window_order(container_id, deleted_at, missing, sort_value, id);
    CREATE INDEX IF NOT EXISTS temp.semantic_window_desc ON semantic_window_order(container_id, deleted_at, missing, sort_value DESC, id);
    CREATE TEMP TABLE IF NOT EXISTS semantic_window_mark (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), container TEXT, field TEXT, data INTEGER, definition INTEGER, ordering INTEGER);`);
  const previous = db.prepare<[], OrderMark>('SELECT * FROM temp.semantic_window_mark WHERE singleton=1').get();
  const reusable = previous && previous.container === containerId && previous.field === fieldId
    && previous.definition === version.definitionRevision && previous.ordering === version.orderRevision;
  if (reusable && previous.data === version.dataRevision) return;
  if (!reusable) db.exec('DELETE FROM temp.semantic_window_order');
  // 字段编辑只重算变过的行。整列定义变化、物理清空或切换排序列才重新建立身份集合。
  const key = field.value_type === 'select' ? `(SELECT key FROM json_each(?) WHERE value ->> '$.id' = cell)`
    : scalarKey(field.value_type, 'cell');
  db.prepare(`WITH cells AS MATERIALIZED (
      SELECT r.id, r.deleted_at, CASE WHEN ${recordFieldVisible('r.id')} THEN v.property_values ->> ? END AS cell
      FROM semantic_records r CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
      WHERE r.container_id=? ${reusable ? 'AND r.changed_revision > ?' : ''})
    INSERT INTO temp.semantic_window_order(id, container_id, deleted_at, sort_value)
    SELECT id, ?, deleted_at, ${key} FROM cells WHERE true
    ON CONFLICT(id) DO UPDATE SET deleted_at=excluded.deleted_at, sort_value=excluded.sort_value`)
    .run(fieldId, `$.${JSON.stringify(fieldId)}`, containerId, ...(reusable ? [previous.data] : []), containerId,
      ...(field.value_type === 'select' ? [field.options_json] : []));
  db.prepare('INSERT OR REPLACE INTO temp.semantic_window_mark VALUES (1, ?, ?, ?, ?, ?)')
    .run(containerId, fieldId, version.dataRevision, version.definitionRevision, version.orderRevision);
}
