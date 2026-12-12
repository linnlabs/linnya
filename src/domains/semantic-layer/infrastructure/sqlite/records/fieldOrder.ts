import type Database from 'better-sqlite3';
import type {
  RecordQueryField,
  RecordQueryFields,
  SemanticRecordSortField,
} from '@app/schemas/semantic-field-values';
import type { SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';
import type { RecordOrderColumn } from '../../../features/records/functions/recordSeek';

export function recordFieldVisible(rowId: string, kindSql = "'record'", propertySql = '?'): string {
  return `EXISTS (SELECT 1 FROM semantic_object_tags t JOIN semantic_tag_fields f ON f.tag_id=t.tag_id
    JOIN semantic_tags tag ON tag.id=t.tag_id AND tag.deleted_at IS NULL
    WHERE t.object_kind=${kindSql} AND t.object_id=${rowId} AND f.property_id=${propertySql})`;
}
export function scalarKey(type: string, expression: string): string {
  if (type === 'file_links') return `semantic_file_name(json_extract(${expression},'$.locators[0]'))`;
  if (type === 'schedule') return `json_extract(${expression},'$.nextAt')`;
  if (type === 'datetime') return `semantic_instant_ms(${expression})`;
  if (type === 'text' || type === 'url') return `semantic_fold(${expression})`;
  return expression;
}
interface OrderMark {
  readonly slot: 0 | 1;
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
/** 保留最近用的两个排序窗口，分屏来回读不重建。键、水位和索引随外层事务提交或回滚。 */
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
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS semantic_window_mark(
    slot INTEGER PRIMARY KEY,container TEXT NOT NULL,fields TEXT NOT NULL,data INTEGER NOT NULL,
    definition INTEGER NOT NULL,ordering INTEGER NOT NULL,access INTEGER NOT NULL)`);
  const marks = db.prepare<[], OrderMark & { access: number }>(
    'SELECT * FROM temp.semantic_window_mark ORDER BY access DESC'
  ).all();
  const previous = marks.find(mark => mark.container === container && mark.fields === signature);
  const used = marks[0]?.access ?? 0;
  const slot = previous?.slot ?? (marks.length < 2 ? (marks[0]?.slot === 0 ? 1 : 0) : marks[1].slot);
  const table = `semantic_window_order_${slot}`;
  const index = `semantic_window_sorted_${slot}`;
  const reuse = previous && previous.definition === version.definitionRevision &&
    previous.ordering === version.orderRevision;
  if (reuse && previous.data === version.dataRevision) {
    if (previous.access !== used)
      db.prepare('UPDATE temp.semantic_window_mark SET access=? WHERE slot=?').run(used + 1, slot);
    return { order, table };
  }
  if (!previous) {
    db.exec(`DROP TABLE IF EXISTS temp.${table};
      CREATE TEMP TABLE ${table}(id TEXT PRIMARY KEY,container_id TEXT NOT NULL,
        deleted_at INTEGER,position_key TEXT NOT NULL,k0,k1,k2) WITHOUT ROWID;
      CREATE INDEX temp.${index} ON ${table}(container_id,deleted_at,${order.map(c => c.sql + (c.desc ? ' DESC' : ' ASC')).join(',')})`);
  } else if (!reuse) {
    db.exec(`DELETE FROM temp.${table}`);
  }
  const definitions = fields.map(s => field(s.fieldId));
  const cols = fields.map((_, i) => `k${i}`);
  const cells = fields.map(
    (_, i) => `CASE WHEN ${recordFieldVisible('r.id')} THEN v.property_values ->> ? END AS cell${i}`
  );
  db.prepare(
    `WITH cells AS MATERIALIZED (SELECT r.id,r.container_id,r.deleted_at,r.position_key,${cells.join(',')}
    FROM semantic_records r CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
    WHERE r.container_id=? ${reuse ? 'AND r.changed_revision>?' : ''})
    INSERT OR REPLACE INTO temp.${table}(id,container_id,deleted_at,position_key,${cols.join(',')})
    SELECT id,container_id,deleted_at,position_key,${definitions.map(sortKey).join(',')} FROM cells`
  ).run(
    ...fields.flatMap(s => [s.fieldId, `$.${JSON.stringify(s.fieldId)}`]),
    container,
    ...(reuse ? [previous.data] : []),
    ...definitions.flatMap(f => (f.valueType === 'select' ? [JSON.stringify(f.options)] : []))
  );
  db.prepare('INSERT OR REPLACE INTO temp.semantic_window_mark VALUES (?,?,?,?,?,?,?)').run(
    slot,
    container,
    signature,
    version.dataRevision,
    version.definitionRevision,
    version.orderRevision,
    used + 1
  );
  return { order, table };
}
