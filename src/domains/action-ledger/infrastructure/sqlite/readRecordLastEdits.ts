import type Database from 'better-sqlite3';
import type { ActionActorKind } from '../../definitions/actionLedger';

export interface RecordLastEdit {
  readonly at: number;
  readonly kind: ActionActorKind;
  readonly agentId: string | null;
  readonly rootAgentId: string | null;
}

/**
 * 各行最后一次改值是谁、在什么时候，口径同 readRecordValueChanges；空行没有改过值，取新建那一笔。
 * 每格来源答不了这个问题：改列类型也会换掉来源，外部命令行与 Agent 的来源同为运行，
 * 而且运行记录随对话删除后查不回 Agent。账本登记时已把这些身份存在行里。
 */
export function readRecordLastEdits(
  db: Database.Database,
  ids: readonly string[]
): ReadonlyMap<string, RecordLastEdit> {
  const rows = db
    .prepare<[string], RecordLastEdit & { record_id: string }>(
      `SELECT e.record_id, e.recorded_at AS at, e.actor_kind AS kind, e.agent_id AS agentId, e.root_agent_id AS rootAgentId
     FROM json_each(?) row CROSS JOIN action_ledger_record_entries e ON e.id=(
       SELECT id FROM action_ledger_record_entries WHERE record_id=row.value
         AND (action='create' OR (action IN ('set_props','revoke_claim','tag') AND field_ids <> '[]'))
       ORDER BY id DESC LIMIT 1)`
    )
    .all(JSON.stringify(ids));
  return new Map(rows.map(({ record_id, ...edit }) => [record_id, edit]));
}
