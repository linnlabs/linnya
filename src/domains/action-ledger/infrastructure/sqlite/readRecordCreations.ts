import type Database from 'better-sqlite3';

/** 同一毫秒内的一批创建按账本插入顺序区分；行的手动位置和后续编辑不改变它。 */
export function readRecordCreations(db: Database.Database, ids: readonly string[]) {
  const rows = db
    .prepare<[string], { record_id: string; recorded_at: number; id: number }>(
      `SELECT e.record_id,e.recorded_at,e.id FROM json_each(?) row
     CROSS JOIN action_ledger_record_entries e ON e.record_id=row.value AND e.action='create' ORDER BY e.id`
    )
    .all(JSON.stringify(ids));
  return new Map(rows.map(row => [row.record_id, { at: row.recorded_at, order: row.id }]));
}
