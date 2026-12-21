import { isWorkbenchConflictError, readWorkbenchBatch, replyWorkbenchBatch } from '../adapters/workbenchClient';
import { summarizeBatchResult, type WorkbenchBatchOutcome } from '../functions/batchProjection';
import { useWorkbenchBatchStore } from '../store/workbenchBatchStore';

let latest = 0;

/** 请求方停止后清单会撤下，所以每次变化都重读；只认最后一次的结果。 */
export async function refreshWorkbenchBatch(): Promise<void> {
  const request = ++latest;
  try {
    const batch = await readWorkbenchBatch();
    if (request === latest) useWorkbenchBatchStore().applyBatch(batch);
  } catch (error: unknown) {
    console.warn('[workbench] 读取待确认清单失败', error);
  }
}

/** `itemIds` 为 null 表示取消。提交失败时清单留在原处，由用户重试。 */
export async function submitWorkbenchBatch(id: string, itemIds: readonly string[] | null): Promise<WorkbenchBatchOutcome> {
  let outcome: WorkbenchBatchOutcome;
  try {
    outcome = summarizeBatchResult((await replyWorkbenchBatch(id, { item_ids: itemIds && [...itemIds] })).results);
  } catch (error: unknown) {
    if (!isWorkbenchConflictError(error)) throw error;
    outcome = { kind: 'closed' };
  }
  await refreshWorkbenchBatch();
  return outcome;
}
