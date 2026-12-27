import { taskWriteSummary } from '../tasks/strandedTasks';
import { uniqueIssues, uniqueMessage, uniqueOccupant, type UniqueIssue } from './uniqueConflicts';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { guardAgentChange, writeAgentPlans } from './agentGuard';
import { assertNoSourceColumnLocks } from '../ingest/locks';
import { errorToString } from '@linnya/foundation';
import {
  writeSemanticRecordChunks,
  type SemanticRecordChange,
  type SemanticRecordWriteReceipt,
  type SemanticRecordBatchResult,
  type SemanticRecordWriteFailure,
} from '@plugin/backend/semanticRecords';
import { ZodError } from 'zod';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { InputFailure, createChangePreparation } from './prepareChange';
import { writeFailureMessage } from './writeFailureMessage';
import { readableIssues } from '../inputIssues/readableIssues';

class AtomicBatchRejection extends Error {
  constructor(readonly rejection: Extract<SemanticRecordBatchResult, { kind: 'rejected' }>) {
    super(rejection.failure.kind);
  }
}

export type BatchMode = 'auto' | 'atomic' | 'chunked';
export const atomicRowLimit = 500;
export async function writeRowBatch(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  items: readonly unknown[],
  mode: BatchMode,
  signal?: AbortSignal,
  guard?: { db: PluginSqliteDatabasePort; project: string; conversationId?: string },
  checkpoint?: {
    db: PluginSqliteDatabasePort;
    advance(count: number): void;
    /** 一批提交之后调用，带这一批新写记录的回执。 */
    report?(receipts: readonly SemanticRecordWriteReceipt[]): void;
  }
) {
  let committed = 0,
    batches = 0;
  let conflicts: UniqueIssue[] | undefined;
  const rejected = (
    failedIndex: number | null,
    failure: SemanticRecordWriteFailure | { kind: string; message: string; fieldId?: string },
    firstUncommitted: number | null = committed
  ) => {
    const conflictId =
      failure.kind === 'unique_conflict'
        ? 'conflictId' in failure && typeof failure.conflictId === 'string'
          ? failure.conflictId
          : conflicts?.find(issue => issue.conflictId)?.conflictId
        : undefined;
    // 命令行回执保持原样；界面回执带占用记录的身份，由界面按语言写说明。
    const conflict =
      !guard && conflictId
        ? uniqueOccupant(runtime.access.records, runtime.layoutFor(table), conflictId)
        : undefined;
    return {
      ok: false as const,
      code: failure.kind,
      message:
        'message' in failure
          ? failure.message
          : failure.kind === 'unique_conflict'
            ? (conflicts?.[0]?.message ??
              uniqueMessage(
                runtime.access.records,
                runtime.layoutFor(table),
                failure.fieldId,
                failure.conflictId
              ))
            : writeFailureMessage(failure),
      ...(conflict && { conflict }),
      ...(conflicts?.length && { conflicts }),
      committed,
      batches,
      firstUncommitted,
      failedIndex,
      failure,
    };
  };
  if (!items.length || (mode === 'atomic' && items.length > atomicRowLimit))
    return rejected(null, {
      kind: 'invalid_batch_size',
      message: '原子批次需要 1 至 500 项操作。',
    });
  const chunked = mode === 'chunked' || items.length > atomicRowLimit;
  let preparingIndex: number | null = null;
  function prepare(itemsToWrite: readonly unknown[]) {
    const convert = createChangePreparation(runtime, table, runtime.layoutFor(table));
    const changes = itemsToWrite.map((item, index) => {
      preparingIndex = committed + index;
      return convert(item);
    });
    preparingIndex = null;
    return changes;
  }
  const records = runtime.access.records;
  const summary = taskWriteSummary(runtime.db, table);
  let receipts: readonly SemanticRecordWriteReceipt[] = [];
  let writing = false;
  function commit(batch: readonly SemanticRecordChange[]): SemanticRecordBatchResult {
    if (signal?.aborted) throw new InputFailure('cancelled', '命令已取消。');
    // 等待期间其他连接可能追加行或修改字段；按新的表尾及活动定义解释这一批。
    const changes = committed ? prepare(items.slice(committed, committed + batch.length)) : batch;
    function write(apply: () => SemanticRecordBatchResult) {
      writing = true;
      const persist = () => {
        const result = apply();
        if (result.kind === 'written') checkpoint?.advance(result.receipts.length);
        return result;
      };
      const result = checkpoint
        ? createWorkspaceWriteTransaction(checkpoint.db, persist)()
        : persist();
      writing = false;
      return result;
    }
    // 在写锁里核对当前来源列锁定、任务列及领取者，成批写也不能绕过保护。
    const result = guard
      ? createWorkspaceWriteTransaction(guard.db, () => {
          const layout = runtime.layoutFor(table);
          const bindings = taskBindings(layout);
          // 列权限与自动录入来源锁对所有表生效，不只是任务表。
          const guarded = changes.map((change, index) => {
            preparingIndex = committed + index;
            assertNoSourceColumnLocks(runtime.db, table, layout, change);
            return guardAgentChange(
              change,
              layout,
              bindings,
              change.kind === 'create' ? null : records.read(change.id),
              guard.conversationId,
              runtime
            );
          });
          preparingIndex = null;
          const result = write(() => writeAgentPlans(runtime, guarded));
          if (result.kind === 'written') guarded.forEach(summary.add);
          return result;
        })()
      : createWorkspaceWriteTransaction(runtime.db, () => {
          const layout = runtime.layoutFor(table);
          changes.forEach((change, index) => {
            preparingIndex = committed + index;
            assertNoSourceColumnLocks(runtime.db, table, layout, change);
          });
          preparingIndex = null;
          return write(() => records.writeBatch(changes));
        })();
    if (result.kind === 'written') {
      committed += result.receipts.length;
      batches++;
      receipts = result.receipts;
      checkpoint?.report?.(result.receipts);
    }
    return result;
  }
  // 有唯一约束时，不可将前一段永久提交后才发现后一段重复。仍按宿主上限分段，共用外层写锁。
  function atomicChunks(
    changes: readonly SemanticRecordChange[]
  ): Extract<SemanticRecordBatchResult, { kind: 'rejected' }> | undefined {
    try {
      createWorkspaceWriteTransaction(runtime.db, () => {
        for (let start = 0; start < changes.length; start += atomicRowLimit) {
          const result = commit(changes.slice(start, start + atomicRowLimit));
          if (result.kind === 'rejected')
            throw new AtomicBatchRejection({
              ...result,
              changeIndex: result.changeIndex === null ? null : start + result.changeIndex,
            });
        }
      })();
    } catch (error) {
      committed = 0;
      batches = 0;
      if (error instanceof AtomicBatchRejection) return error.rejection;
      throw error;
    }
  }
  try {
    if (signal?.aborted) throw new InputFailure('cancelled', '命令已取消。');
    // 宿主接收已解析的记录操作，输入不合法时在启动导入前就给出文件行号。
    const changes = prepare(items);
    const result = !chunked
      ? commit(changes)
      : !checkpoint && runtime.layoutFor(table).columns.some(c => c.unique)
        ? atomicChunks(changes)
        : (await writeSemanticRecordChunks({ ...records, writeBatch: commit }, changes)).rejection;
    if (result?.kind === 'rejected' && result.failure.kind === 'unique_conflict')
      conflicts = uniqueIssues(runtime, table, runtime.layoutFor(table), changes);
    if (result?.kind === 'rejected')
      return rejected(
        result.changeIndex === null ? null : committed + result.changeIndex,
        result.failure
      );
  } catch (error) {
    if (writing && !(error instanceof InputFailure))
      return rejected(null, { kind: 'commit_unknown', message: errorToString(error) }, null);
    if (error instanceof TaskFailure)
      return rejected(preparingIndex, {
        kind: error.code,
        message: error.message,
        ...(error.fieldId ? { fieldId: error.fieldId } : {}),
      });
    if (error instanceof InputFailure)
      return rejected(preparingIndex, {
        kind: error.code,
        message: error.message,
        fieldId: error.fieldId,
      });
    if (error instanceof ZodError)
      return rejected(preparingIndex, {
        kind: 'invalid_input',
        message: readableIssues(error.issues),
      });
    return rejected(null, { kind: 'preparation_failed', message: errorToString(error) });
  }
  return {
    ok: true as const,
    result: { committed, batches, ...(!chunked && { receipts }), ...summary.fields() },
  };
}
