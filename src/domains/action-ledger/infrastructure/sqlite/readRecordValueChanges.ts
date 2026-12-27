import type Database from 'better-sqlite3';
import type { ActionActorKind } from '../../definitions/actionLedger';

/**
 * 各行最后一次改值的时刻：新建、改格子和收回领取时改的格子。只认 field_ids 非空的账目，
 * 领取、移动、回收和恢复不改值，不算“动过”。改列定义走结构改动批次，本来就不逐行入账。
 * 先确定最后一笔再核对执行者，否则 Agent 改过之后还会命中用户更早的改值。
 */
export function readRecordValueChanges(
  db: Database.Database, ids: readonly string[], fieldId?: string, lastActor?: ActionActorKind,
) {
  const rows = db.prepare<[
    { ids: string; fieldId: string | null; lastActor: ActionActorKind | null },
  ], { record_id: string; at: number }>(`
    SELECT e.record_id, e.recorded_at AS at FROM json_each($ids) row
    CROSS JOIN action_ledger_record_entries e ON e.id = (
      SELECT change.id FROM action_ledger_record_entries change
      WHERE change.record_id = row.value AND change.action IN ('create','set_props','revoke_claim')
        AND change.field_ids <> '[]'
        AND ($fieldId IS NULL OR EXISTS (SELECT 1 FROM json_each(change.field_ids) WHERE value = $fieldId))
      ORDER BY change.recorded_at DESC, change.id DESC LIMIT 1
    )
    WHERE $lastActor IS NULL OR e.actor_kind = $lastActor
  `).all({ ids: JSON.stringify(ids), fieldId: fieldId ?? null, lastActor: lastActor ?? null });
  return new Map(rows.map(row => [row.record_id, row.at]));
}
