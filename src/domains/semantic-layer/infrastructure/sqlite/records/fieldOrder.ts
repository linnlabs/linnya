import type Database from 'better-sqlite3';
import type {
  RecordQueryField,
  RecordQueryFields,
  SemanticRecordSortField,
} from '@app/schemas/semantic-field-values';
import type { SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';
import type { RecordOrderColumn } from '../../../features/records/functions/recordSeek';

export function recordFieldVisible(rowId: string, kindSql = "'record'"): string {
  return `EXISTS (SELECT 1 FROM semantic_object_tags t JOIN semantic_tag_fields f ON f.tag_id=t.tag_id
    JOIN semantic_tags tag ON tag.id=t.tag_id AND tag.deleted_at IS NULL
    WHERE t.object_kind=${kindSql} AND t.object_id=${rowId} AND f.property_id=?)`;
}
export function scalarKey(type: string, expression: string): string {
  if (type === 'file_links') return `semantic_file_name(json_extract(${expression},'$.locators[0]'))`;
  if (type === 'schedule') return `json_extract(${expression},'$.nextAt')`;
  if (type === 'datetime') return `semantic_instant_ms(${expression})`;
  if (type === 'text' || type === 'url') return `semantic_fold(${expression})`;
  return expression;
}
interface OrderMark {
  container: string;
  fields: string;
  data: number;
  definition: number;
  ordering: number;
}
export const positionOrder: readonly RecordOrderColumn[] = [
  { sql: 'position_key', desc: false },
  { sql: 'id', desc: false },
];
export function sortKey(field: RecordQueryField, index: number) {
  return field.valueType === 'select'
    ? `(SELECT key FROM json_each(?) WHERE value ->> '$.id'=cell${index})`
    : scalarKey(field.valueType, `cell${index}`);
}
/** 同一连接只保留当前排序组合。键、水位和索引一起提交，外层预览回滚时三者也一起回滚。 */
export function prepareFieldOrder(
  db: Database.Database,
  container: string,
  fields: readonly SemanticRecordSortField[],
  field: RecordQueryFields,
  version: SemanticRecordWindowVersion
) {
  const order = [
    ...fields.flatMap((s, i) => [
      { sql: `(k${i} IS NULL)`, desc: false },
      { sql: `coalesce(k${i},0)`, desc: s.direction === 'desc' },
    ]),
    ...positionOrder,
  ];
  const signature = JSON.stringify(fields.map(s => [s.fieldId, s.direction]));
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS semantic_window_order(id TEXT PRIMARY KEY,container_id TEXT NOT NULL,deleted_at INTEGER,position_key TEXT NOT NULL,k0,k1,k2) WITHOUT ROWID;
    CREATE TEMP TABLE IF NOT EXISTS semantic_window_mark(singleton INTEGER PRIMARY KEY,container TEXT, fields TEXT,data INTEGER,definition INTEGER,ordering INTEGER)`);
  const previous = db
    .prepare<[], OrderMark>('SELECT * FROM temp.semantic_window_mark WHERE singleton=1')
    .get();
  const sameSort = previous?.fields === signature;
  const reuse =
    sameSort &&
    previous.container === container &&
    previous.definition === version.definitionRevision &&
    previous.ordering === version.orderRevision;
  if (reuse && previous.data === version.dataRevision) return order;
  if (!reuse) db.exec('DELETE FROM temp.semantic_window_order');
  if (!sameSort)
    db.exec(`DROP INDEX IF EXISTS temp.semantic_window_sorted;
    CREATE INDEX temp.semantic_window_sorted ON semantic_window_order(container_id,deleted_at,${order.map(c => c.sql + (c.desc ? ' DESC' : ' ASC')).join(',')})`);
  const definitions = fields.map(s => field(s.fieldId));
  const cols = fields.map((_, i) => `k${i}`);
  const cells = fields.map(
    (_, i) => `CASE WHEN ${recordFieldVisible('r.id')} THEN v.property_values ->> ? END AS cell${i}`
  );
  db.prepare(
    `WITH cells AS MATERIALIZED (SELECT r.id,r.container_id,r.deleted_at,r.position_key,${cells.join(',')}
    FROM semantic_records r CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
    WHERE r.container_id=? ${reuse ? 'AND r.changed_revision>?' : ''})
    INSERT OR REPLACE INTO temp.semantic_window_order(id,container_id,deleted_at,position_key,${cols.join(',')})
    SELECT id,container_id,deleted_at,position_key,${definitions.map(sortKey).join(',')} FROM cells`
  ).run(
    ...fields.flatMap(s => [s.fieldId, `$.${JSON.stringify(s.fieldId)}`]),
    container,
    ...(reuse ? [previous.data] : []),
    ...definitions.flatMap(f => (f.valueType === 'select' ? [JSON.stringify(f.options)] : []))
  );
  db.prepare('INSERT OR REPLACE INTO temp.semantic_window_mark VALUES (1,?,?,?,?,?)').run(
    container,
    signature,
    version.dataRevision,
    version.definitionRevision,
    version.orderRevision
  );
  return order;
}
