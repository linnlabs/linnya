import { conflictCells, uniqueIssues, uniqueMessage, uniqueOccupant } from '../recordWrites/uniqueConflicts';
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
    if (msg.op === 'appendRow') return [prepare({ op: 'add', cells: msg.request.cells ?? {} })];
    const [positionKey] = positionsAfter(records, containerId, msg.request.afterRowId, new Set());
    return [prepare({ op: 'add', cells: msg.request.cells ?? {}, positionKey })];
  }
  const rows = 'rows' in msg.request ? msg.request.rows : [msg.request];
  if (!rows.length || rows.length > atomicRowLimit)
    throw new InputFailure('invalid_batch_size', '每次请选择 1 至 500 条记录。');
  const ids = new Set(rows.map(r => r.rowId));
  if (ids.size !== rows.length) throw new InputFailure('invalid_input', '选区中有重复的记录。');
  const positions =
    'afterRowId' in msg.request
      ? positionsAfter(records, containerId, msg.request.afterRowId, ids)
      : undefined;
  return rows.map(({ rowId: id, expectedVersion: expectedRevision }, i) => {
    const row = records.read(id);
    if (!row || row.containerId !== containerId || (msg.op === 'deleteRows' && row.inTrash))
      throw new InputFailure('record_unavailable', '所选记录已不在本表中。');
    const restoring = msg.op === 'restoreRow' || msg.op === 'restoreRows';
    if (restoring && !row.inTrash)
      throw new InputFailure('record_unavailable', '所选记录已不在回收站。');
    if (positions) return { kind: 'move', id, expectedRevision, positionKey: positions[i] };
    return {
      kind: restoring ? 'restore' : 'trash',
      id,
      // 回收站里的行内容不可能被人改，只可能被系统列补值，按这一行现在的版本恢复。
      expectedRevision: restoring ? row.revision : expectedRevision,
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
      const result = runtime.access.records.writeBatch(changes);
      if (
        msg.op === 'restoreRows' &&
        result.kind === 'rejected' &&
        result.failure.kind === 'unique_conflict'
      ) {
        // 记录端口已回滚这批行。仍在外层写锁内，能区分同批互撞与被活动记录占用。
        const table = msg.request.containerId;
        const issues = uniqueIssues(runtime, table, runtime.layoutFor(table), changes);
        return { ...result, conflicts: conflictCells(issues) };
      }
      return result;
    })();
    if (batch.kind === 'rejected') {
      const layout = runtime.layoutFor(msg.request.containerId);
      const conflict =
        batch.failure.kind === 'unique_conflict'
          ? uniqueOccupant(runtime.access.records, layout, batch.failure.conflictId)
          : undefined;
      return {
        ok: false,
        code: batch.failure.kind,
        ...(conflict && { conflict }),
        ...('conflicts' in batch && { conflicts: batch.conflicts }),
        message:
          batch.failure.kind === 'unique_conflict'
            ? uniqueMessage(
                runtime.access.records,
                layout,
                batch.failure.fieldId,
                batch.failure.conflictId
              )
            : '未能保存对所选记录的更改。',
      };
    }
    const rows = batch.receipts.map(({ id, revision }) => ({ rowId: id, version: revision }));
    if ('rows' in msg.request) return { ok: true, result: rows };
    return { ok: true, result: rows[0] };
  } catch (error) {
    if (error instanceof InputFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
