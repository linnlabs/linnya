import type Database from 'better-sqlite3';

/**
 * 各行最后一次改值的时刻：新建、改格子和收回领取时改的格子。只认 field_ids 非空的账目，
 * 领取、移动、回收和恢复不改值，不算“动过”。改列定义走结构改动批次，本来就不逐行入账。
 */
export function readRecordValueChanges(db: Database.Database, ids: readonly string[], fieldId?: string) {
  const rows = db
    .prepare<[{ ids: string; fieldId: string | null }], { record_id: string; at: number }>(
      `SELECT e.record_id, MAX(e.recorded_at) AS at FROM json_each($ids) row
     CROSS JOIN action_ledger_record_entries e ON e.record_id=row.value
     WHERE e.action IN ('create','set_props','revoke_claim') AND e.field_ids <> '[]'
       AND ($fieldId IS NULL OR EXISTS (SELECT 1 FROM json_each(e.field_ids) WHERE value = $fieldId))
     GROUP BY e.record_id`
    )
    .all({ ids: JSON.stringify(ids), fieldId: fieldId ?? null });
  return new Map(rows.map(row => [row.record_id, row.at]));
}
