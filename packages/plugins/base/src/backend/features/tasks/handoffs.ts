import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { SemanticTargetSchema } from '@app/schemas/semantic-field-values';
import { z } from 'zod';
import type { TaskAction } from './actions';
import { TaskFailure } from './functions/resolveTaskBindings';

/** 领取和交付可跨运行重试。保存原始业务回执，避免再次领取时误读后来的交付物或退回意见。 */
export const handoffMigration: PluginMigrationDefinition = {
  version: 4,
  description: 'Task handoff receipts',
  up(db) {
    db.exec(`CREATE TABLE base_task_handoffs (
  table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, intent TEXT NOT NULL, row_id TEXT NOT NULL,
  from_version INTEGER NOT NULL, version INTEGER NOT NULL, action TEXT NOT NULL,
  note TEXT NOT NULL, receipt_json TEXT NOT NULL, PRIMARY KEY(table_id,conversation_id,intent)
); CREATE INDEX base_task_handoffs_row ON base_task_handoffs(table_id,row_id,action,version DESC)`);
  },
};
const edge = z.object({
  target: SemanticTargetSchema,
  state: z.enum(['active', 'in_trash', 'dangling', 'hidden', 'tag_mismatch']),
  // 活动目标的可读信息（见 handoffTargets.ts）。2026-12-10 之前保存的回执没有这些键，重放时照旧只给身份。
  title: z.string().optional(),
  locator: z.string().optional(),
  table: z.object({ id: z.string(), name: z.string(), locator: z.string().optional() }).optional(),
  fields: z.record(z.string(), z.string()).optional(),
});
const receipt = z.object({
  agentId: z.string().optional(),
  rowId: z.string(),
  version: z.number(),
  action: z.enum(['claim', 'submit', 'release']),
  note: z.string(),
  inputs: z.array(edge),
  outputs: z.array(edge),
  returnNote: z.string().nullable(),
});
export type HandoffReceipt = z.input<typeof receipt>;
const previous = z.object({ from_version: z.number(), receipt_json: z.string() });
export function replayHandoff(
  db: PluginSqliteDatabasePort,
  table: string,
  conversation: string,
  request: TaskAction
) {
  const raw = db
    .prepare(
      'SELECT from_version,receipt_json FROM base_task_handoffs WHERE table_id=? AND conversation_id=? AND intent=?'
    )
    .get(table, conversation, request.key);
  if (!raw) return null;
  const stored = previous.parse(raw),
    result = receipt.parse(JSON.parse(stored.receipt_json));
  if (
    request.rowId !== result.rowId ||
    request.revision !== stored.from_version ||
    request.action !== result.action ||
    request.note !== result.note
  )
    throw new TaskFailure('idempotency_conflict', '这个对话已将幂等键用于另一项任务操作。');
  return result;
}
export function saveHandoff(
  db: PluginSqliteDatabasePort,
  table: string,
  conversation: string,
  request: TaskAction,
  result: HandoffReceipt
) {
  db.prepare(
    'INSERT INTO base_task_handoffs(table_id,conversation_id,intent,row_id,from_version,version,action,note,receipt_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
  ).run(
    table,
    conversation,
    request.key,
    request.rowId,
    request.revision,
    result.version,
    result.action,
    result.note,
    JSON.stringify(result),
    Date.now()
  );
}
export function submissionNotes(
  db: PluginSqliteDatabasePort,
  table: string,
  ids: readonly string[]
) {
  const rows = db
    .prepare(
      `SELECT h.row_id AS rowId,h.note FROM json_each(?) page JOIN base_task_handoffs h
    ON h.table_id=? AND h.row_id=page.value AND h.action='submit' AND h.version=(SELECT max(s.version)
    FROM base_task_handoffs s WHERE s.table_id=h.table_id AND s.row_id=h.row_id AND s.action='submit')`
    )
    .all(JSON.stringify(ids), table);
  return new Map(
    rows.map(raw => {
      const row = z.object({ rowId: z.string(), note: z.string() }).parse(raw);
      return [row.rowId, row.note];
    })
  );
}
