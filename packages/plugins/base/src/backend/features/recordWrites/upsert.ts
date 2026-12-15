import { syncReceipt } from '../../../shared/features/csv/messages';
import { issueSummary, preflightRows, sampleLimit, type SyncInput } from './preflightRows';
import { strandedTasksSchema } from '../../../shared/features/tasks/messages';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { JsonValueSchema } from '@app/schemas';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { commitMatchedRows, matchingColumn, MatchFailure } from './matchRows';
import { createCellPreparation, InputFailure } from './prepareChange';

// 同一请求重试时，原先的新增已经变成一次匹配，不能拿第二次推导的 set 重放宿主的 create。
export const upsertMigration: PluginMigrationDefinition = {
  version: 12,
  description: 'Keyed row write receipts',
  up(db) {
    db.exec(`CREATE TABLE base_upsert_receipts (
      table_id TEXT NOT NULL REFERENCES base_documents(node_id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL, intent TEXT NOT NULL, digest TEXT NOT NULL, receipt_json TEXT NOT NULL,
      PRIMARY KEY(table_id, conversation_id, intent))`);
  },
};
const cells = z.record(z.string().min(1), JsonValueSchema);
export const upsertInput = z.union([cells.transform(row => [row]), z.array(cells).min(1)]);
const receipt = syncReceipt.extend({
  strandedTasks: strandedTasksSchema.optional(),
  committed: z.int(),
  createdCount: z.int(),
  updatedCount: z.int(),
  receipts: z.array(z.object({ id: z.string(), revision: z.int(), op: z.enum(['add', 'set']) })),
});
const saved = z.object({ digest: z.string(), receipt_json: z.string() });

export function upsertRows(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  key: string,
  input: z.output<typeof upsertInput>,
  conversation: string | undefined,
  intent?: string,
  signal?: AbortSignal
) {
  const { db } = runtime;
  const digest =
    intent &&
    createHash('sha256')
      .update(JSON.stringify([key, input]))
      .digest('hex');
  try {
    return createWorkspaceWriteTransaction(db, () => {
      if (intent) {
        if (!conversation)
          throw new InputFailure('conversation_required', '使用幂等键需要当前对话。');
        const prior = db
          .prepare(
            'SELECT digest,receipt_json FROM base_upsert_receipts WHERE table_id=? AND conversation_id=? AND intent=?'
          )
          .get(table, conversation, intent);
        if (prior) {
          const row = saved.parse(prior);
          if (row.digest !== digest)
            throw new InputFailure('idempotency_conflict', '此幂等键已用于不同内容或匹配列。');
          return { ok: true as const, result: receipt.parse(JSON.parse(row.receipt_json)) };
        }
      }
      const layout = runtime.layoutFor(table);
      const field = matchingColumn(layout, key).columnId;
      const parse = createCellPreparation(runtime, layout);
      const rows = input.map((row, i) => {
        const item: SyncInput = { row: i + 1, cells: {}, errors: [] };
        for (const [name, raw] of Object.entries(row)) {
          try {
            const [id, cell] = parse(name, raw);
            if (id === field && (typeof raw === 'string' || typeof raw === 'number'))
              item.matchValue = raw;
            if (Object.prototype.hasOwnProperty.call(item.cells, id))
              throw new InputFailure('invalid_cell', '不可同时使用列名和字段 ID 填写同一列。', id);
            item.cells[id] = cell;
          } catch (error) {
            if (!(error instanceof InputFailure)) throw error;
            item.errors.push(error);
          }
        }
        return item;
      });
      const check = preflightRows(runtime, table, layout, rows, {
        field,
        agent: { conversationId: conversation },
        columnNames: new Map(layout.columns.map(col => [col.columnId, col.label ?? col.columnId])),
      });
      if (check.first) {
        const { index, error } = check.first;
        return {
          ok: false as const,
          code: error.code,
          committed: 0,
          failedIndex: index,
          fieldId: error.fieldId,
          message: `第 ${index + 1} 项：${error.message}`,
          ...issueSummary(check.issues),
          conflictCount: check.counts.conflictCount,
          approvalRequiredCount: check.counts.approvalRequiredCount,
          ...(error instanceof MatchFailure &&
            error.inputIndices && { inputIndices: error.inputIndices }),
          ...(error instanceof MatchFailure && error.rowIds && { rowIds: error.rowIds }),
          ...(check.conflicts.length && { conflicts: check.conflicts.slice(0, sampleLimit) }),
        };
      }
      const { receipts, changedCount } = commitMatchedRows(
        runtime,
        table,
        check.valid.map(item => item.plan),
        signal
      );
      const result = {
        ...check.notices,
        ...check.counts,
        changedCount,
        committed: receipts.length,
        receipts,
      };
      if (intent)
        db.prepare('INSERT INTO base_upsert_receipts VALUES (?,?,?,?,?)').run(
          table,
          conversation,
          intent,
          digest,
          JSON.stringify(result)
        );
      return { ok: true as const, result };
    })();
  } catch (error) {
    if (!(error instanceof InputFailure || error instanceof TaskFailure)) throw error;
    return {
      ok: false as const,
      code: error.code,
      committed: 0,
      fieldId: error.fieldId,
      message: error.message,
    };
  }
}
