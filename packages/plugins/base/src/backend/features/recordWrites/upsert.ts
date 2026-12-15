import { taskWriteSummary } from '../tasks/strandedTasks';
import { strandedTasksSchema } from '../../../shared/features/tasks/messages';
import { uniqueIssues } from './uniqueConflicts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { JsonValueSchema } from '@app/schemas';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { commitMatchedRows, matchingColumn, MatchFailure, prepareMatchedRows } from './matchRows';
import { InputFailure, resolveColumn } from './prepareChange';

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
const receipt = z.object({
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
  let index: number | undefined;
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
      const rows = input.map((row, i) => {
        index = i;
        const entries = Object.entries(row).map(
          ([name, value]) => [resolveColumn(layout, name).columnId, value] as const
        );
        const values = Object.fromEntries(entries);
        if (Object.keys(values).length !== entries.length)
          throw new InputFailure('invalid_cell', '不可同时使用列名和字段 ID 填写同一列。');
        return values;
      });
      const prepare = prepareMatchedRows(
        runtime,
        table,
        layout,
        field,
        rows.map(row => row[field]),
        conversation
      );
      const changes = rows.map((row, i) => {
        index = i;
        return prepare(row, i);
      });
      // 匹配键以外也可能写入唯一字段，失败时要能按输入行、列找到整批冲突。
      const conflicts = uniqueIssues(
        runtime,
        table,
        layout,
        changes.map(plan => plan.change),
        field
      );
      if (conflicts.length)
        return {
          ok: false as const,
          code: 'unique_conflict',
          committed: 0,
          failedIndex: conflicts[0].index,
          fieldId: conflicts[0].fieldId,
          message: conflicts[0].message,
          conflicts,
        };
      index = undefined;
      const receipts = commitMatchedRows(runtime, table, changes, signal);
      const createdCount = receipts.filter(r => r.op === 'add').length;
      const summary = taskWriteSummary(db, table);
      changes.forEach(summary.add);
      const result = {
        ...summary.fields(),
        committed: receipts.length,
        createdCount,
        updatedCount: receipts.length - createdCount,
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
      failedIndex: index,
      fieldId: error.fieldId,
      message: index === undefined ? error.message : `第 ${index + 1} 项：${error.message}`,
      ...(error instanceof MatchFailure &&
        error.inputIndices && { inputIndices: error.inputIndices }),
      ...(error instanceof MatchFailure && error.rowIds && { rowIds: error.rowIds }),
    };
  }
}
