import { sleep, errorToString } from '@linnya/foundation';
import type {
  SemanticRecordChange,
  SemanticRecordWriteReceipt,
  SemanticRecordBatchResult,
  SemanticRecordWriteFailure,
} from '@plugin/backend/semanticRecords';
import { ZodError } from 'zod';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { InputFailure, createChangePreparation } from './prepareChange';

export type BatchMode = 'auto' | 'atomic' | 'chunked';
const atomicLimit = 500,
  chunkSize = 50,
  intervalMs = 5;
async function yieldBetweenChunks() {
  // 定时器唤醒可能略早；以单调时钟核实从上一批提交到下一批至少经过 5 毫秒。
  const until = performance.now() + intervalMs;
  do {
    await sleep(Math.ceil(until - performance.now()));
  } while (performance.now() < until);
}
export async function writeRowBatch(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  items: readonly unknown[],
  mode: BatchMode,
  signal: AbortSignal
) {
  let committed = 0,
    batches = 0;
  const rejected = (
    failedIndex: number | null,
    failure: SemanticRecordWriteFailure | { kind: string; message: string },
    firstUncommitted: number | null = committed
  ) => ({
    ok: false as const,
    code: failure.kind,
    message: 'message' in failure ? failure.message : `记录写入失败（${failure.kind}）。`,
    committed,
    batches,
    firstUncommitted,
    failedIndex,
    failure,
  });
  if (!items.length || (mode === 'atomic' && items.length > atomicLimit))
    return rejected(null, {
      kind: 'invalid_batch_size',
      message: '原子批次需要 1 至 500 项操作。',
    });
  const chunked = mode === 'chunked' || items.length > atomicLimit;
  let receipts: readonly SemanticRecordWriteReceipt[] = [];
  while (committed < items.length) {
    if (batches) await yieldBetweenChunks();
    if (signal.aborted) return rejected(null, { kind: 'cancelled', message: '命令已取消。' });
    const changes: SemanticRecordChange[] = [];
    try {
      // 每批重新检查表归属与字段绑定。等待期间表可能已被移入回收站。
      const prepare = createChangePreparation(runtime, table, runtime.layoutFor(table));
      for (const raw of items.slice(committed, committed + (chunked ? chunkSize : atomicLimit)))
        changes.push(prepare(raw));
    } catch (error) {
      const code =
        error instanceof InputFailure
          ? error.code
          : error instanceof ZodError
            ? 'invalid_input'
            : 'preparation_failed';
      return rejected(code === 'preparation_failed' ? null : committed + changes.length, {
        kind: code,
        message: errorToString(error),
      });
    }
    let result: SemanticRecordBatchResult;
    try {
      result = runtime.access.records.writeBatch(changes);
    } catch (error) {
      // 只有合同的 rejected 能证明整批回滚；宿主异常时不能指示调用方重送新增行。
      return rejected(null, { kind: 'commit_unknown', message: errorToString(error) }, null);
    }
    if (result.kind === 'rejected')
      return rejected(
        result.changeIndex === null ? null : committed + result.changeIndex,
        result.failure
      );
    committed += changes.length;
    batches++;
    receipts = result.receipts;
    runtime.events.publish(
      result.receipts.flatMap((row, i) => {
        const change = changes[i];
        return change.kind === 'set' && row.revision === change.expectedRevision
          ? []
          : [{ containerId: table, rowId: row.id, version: row.revision }];
      })
    );
  }
  // 大文件的回执保持有界，精确数据按视图分页读；单批交付每一项的 ID 与版本。
  return {
    ok: true as const,
    result: chunked ? { committed, batches } : { committed, batches, receipts },
  };
}
