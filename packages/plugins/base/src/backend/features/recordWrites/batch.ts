import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { taskBindings } from '../tasks/bindings';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { guardAgentWrite } from '../tasks/functions/taskRules';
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

export type BatchMode = 'auto' | 'atomic' | 'chunked';
export const atomicRowLimit = 500;
export async function writeRowBatch(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  items: readonly unknown[],
  mode: BatchMode,
  signal?: AbortSignal,
  guard?: { db: PluginSqliteDatabasePort; project: string } & (
    | { conversationId?: string }
    | { rendererBulkColumn: string }
  ),
  checkpoint?: {
    db: PluginSqliteDatabasePort;
    advance(count: number): void;
    /** 一批提交之后调用，带这一批新写记录的回执。 */
    report?(receipts: readonly SemanticRecordWriteReceipt[]): void;
  }
) {
  let committed = 0,
    batches = 0;
  const rejected = (
    failedIndex: number | null,
    failure: SemanticRecordWriteFailure | { kind: string; message: string; fieldId?: string },
    firstUncommitted: number | null = committed
  ) => ({
    ok: false as const,
    code: failure.kind,
    message: 'message' in failure ? failure.message : writeFailureMessage(failure),
    committed,
    batches,
    firstUncommitted,
    failedIndex,
    failure,
  });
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
  let receipts: readonly SemanticRecordWriteReceipt[] = [];
  let writing = false;
  function commit(batch: readonly SemanticRecordChange[]): SemanticRecordBatchResult {
    if (signal?.aborted) throw new InputFailure('cancelled', '命令已取消。');
    // 等待期间其他连接可能追加行或修改字段；按新的表尾及活动定义解释这一批。
    const changes = committed ? prepare(items.slice(committed, committed + batch.length)) : batch;
    function write(changesToWrite: readonly SemanticRecordChange[]) {
      writing = true;
      const persist = () => {
        const result = records.writeBatch(changesToWrite);
        if (result.kind === 'written') checkpoint?.advance(result.receipts.length);
        return result;
      };
      const result = checkpoint
        ? createWorkspaceWriteTransaction(checkpoint.db, persist)()
        : persist();
      writing = false;
      return result;
    }
    // 在写锁里核对最新角色及领取者，成批写也不能绕过任务审核。
    const result = guard
      ? createWorkspaceWriteTransaction(guard.db, () => {
          const layout = runtime.layoutFor(table);
          const generated = new Set(
            layout.columns.filter(c => c.generation).map(c => c.columnId)
          );
          for (const [index, change] of changes.entries()) {
            const field =
              'cells' in change && Object.keys(change.cells).find(id => generated.has(id));
            if (field) {
              preparingIndex = committed + index;
              throw new InputFailure(
                'generated_column_readonly',
                '生成列不能通过此写入入口修改。',
                field
              );
            }
          }
          const bindings = taskBindings(guard.db, guard.project, table, layout);
          if ('rendererBulkColumn' in guard) {
            if (bindings?.status.columnId === guard.rendererBulkColumn)
              throw new TaskFailure('task_action_required', '状态变更请使用任务命令。');
            return write(changes);
          }
          const guarded = bindings
            ? changes.map((change, index) => {
                preparingIndex = committed + index;
                return guardAgentWrite(
                  change,
                  bindings,
                  change.kind === 'create' ? null : records.read(change.id),
                  guard.conversationId
                );
              })
            : changes;
          preparingIndex = null;
          return write(guarded);
        })()
      : write(changes);
    if (result.kind === 'written') {
      committed += result.receipts.length;
      batches++;
      receipts = result.receipts;
      checkpoint?.report?.(result.receipts);
    }
    return result;
  }
  try {
    if (signal?.aborted) throw new InputFailure('cancelled', '命令已取消。');
    // 宿主接收已解析的记录操作，输入不合法时在启动导入前就给出文件行号。
    const changes = prepare(items);
    const result = chunked
      ? (await writeSemanticRecordChunks({ ...records, writeBatch: commit }, changes)).rejection
      : commit(changes);
    if (result?.kind === 'rejected')
      return rejected(
        result.changeIndex === null ? null : committed + result.changeIndex,
        result.failure
      );
  } catch (error) {
    if (writing)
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
    result: chunked ? { committed, batches } : { committed, batches, receipts },
  };
}
