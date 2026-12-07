import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { SemanticRecordChange } from '@plugin/backend/semanticRecords';
import type {
  BaseRowEditReceipt,
  BaseRowBatchReceipt,
} from '../../../shared/definitions/rowWindow';
import type { GridMessage } from '../../../shared/features/gridOperations/messages';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { atomicRowLimit } from '../recordWrites/batch';
import { positionsAfter } from './rowPlacement';
type RowMessage = Extract<
  GridMessage,
  {
    op:
      | 'appendRow'
      | 'addRow'
      | 'moveRow'
      | 'deleteRow'
      | 'restoreRow'
      | 'moveRows'
      | 'deleteRows'
      | 'restoreRows';
  }
>;

function rowChanges(runtime: ReturnType<BaseRowsFor>, msg: RowMessage): SemanticRecordChange[] {
  const { containerId } = msg.request,
    { records } = runtime.access;
  if (msg.op === 'appendRow' || msg.op === 'addRow') {
    const prepare = createChangePreparation(runtime, containerId, runtime.layoutFor(containerId));
    if (msg.op === 'appendRow') return [prepare({ op: 'add', cells: {} })];
    const [positionKey] = positionsAfter(records, containerId, msg.request.afterRowId, new Set());
    return [prepare({ op: 'add', cells: msg.request.cells ?? {}, positionKey })];
  }
  const rows = 'rows' in msg.request ? msg.request.rows : [msg.request];
  if (!rows.length || rows.length > atomicRowLimit)
    throw new InputFailure('invalid_batch_size', '一次操作需要 1 至 500 行。');
  const ids = new Set(rows.map(r => r.rowId));
  if (ids.size !== rows.length) throw new InputFailure('invalid_input', '选区中有重复的行。');
  const positions =
    'afterRowId' in msg.request
      ? positionsAfter(records, containerId, msg.request.afterRowId, ids)
      : undefined;
  return rows.map(({ rowId: id, expectedVersion: expectedRevision }, i) => {
    const row = records.read(id);
    if (!row || row.containerId !== containerId || (msg.op === 'deleteRows' && row.inTrash))
      throw new InputFailure('record_unavailable', '目标行已不在这张表的活动选区。');
    if (msg.op === 'restoreRows' && !row.inTrash)
      throw new InputFailure('record_unavailable', '目标行已不在回收站。');
    if (positions) return { kind: 'move', id, expectedRevision, positionKey: positions[i] };
    return {
      kind: msg.op === 'restoreRow' || msg.op === 'restoreRows' ? 'restore' : 'trash',
      id,
      expectedRevision,
    };
  });
}
export function editGridRows(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  msg: RowMessage
): BaseRowEditReceipt | BaseRowBatchReceipt {
  try {
    // 锁内按同一份手动顺序定位锚点并核对表归属；任一行版本过期由记录批次整批回滚。
    const batch = createWorkspaceWriteTransaction(db, () => {
      const changes = rowChanges(runtime, msg);
      return runtime.access.records.writeBatch(changes);
    })();
    if (batch.kind === 'rejected')
      return {
        ok: false,
        code: batch.failure.kind,
        message: `行操作失败（${batch.failure.kind}）。`,
      };
    const rows = batch.receipts.map(({ id, revision }) => ({ rowId: id, version: revision }));
    if ('rows' in msg.request) return { ok: true, result: rows };
    return { ok: true, result: rows[0] };
  } catch (error) {
    if (error instanceof InputFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
