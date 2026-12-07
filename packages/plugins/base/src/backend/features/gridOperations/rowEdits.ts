import type { BaseRowEditReceipt } from '../../../shared/definitions/rowWindow';
import type { GridMessage } from '../../../shared/features/gridOperations/messages';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { publishCommittedRows } from '../recordWrites/commit';
import { positionAfter } from './rowPlacement';
type RowMessage = Extract<GridMessage, { op: 'addRow' | 'moveRow' | 'deleteRow' | 'restoreRow' }>;
export function editGridRow(runtime: ReturnType<BaseRowsFor>, msg: RowMessage): BaseRowEditReceipt {
  const { containerId } = msg.request;
  const prepare = createChangePreparation(runtime, containerId, runtime.layoutFor(containerId));
  function prepareOperation() {
    const records = runtime.access.records;
    switch (msg.op) {
      case 'addRow':
        return prepare({
          op: 'add',
          cells: msg.request.cells ?? {},
          positionKey: positionAfter(records, containerId, msg.request.afterRowId),
        });
      case 'moveRow':
        return prepare({
          op: 'move',
          rowId: msg.request.rowId,
          revision: msg.request.expectedVersion,
          positionKey: positionAfter(
            records,
            containerId,
            msg.request.afterRowId,
            msg.request.rowId
          ),
        });
      case 'restoreRow':
      case 'deleteRow':
        return prepare({
          op: msg.op === 'restoreRow' ? 'restore' : 'delete',
          rowId: msg.request.rowId,
          revision: msg.request.expectedVersion,
        });
    }
  }
  try {
    const changes = [prepareOperation()];
    const result = runtime.access.records.writeBatch(changes);
    if (result.kind === 'rejected')
      return {
        ok: false,
        code: result.failure.kind,
        message: `行操作失败（${result.failure.kind}）。`,
      };
    publishCommittedRows(runtime, containerId, changes, result.receipts);
    const { id, revision } = result.receipts[0];
    return { ok: true, result: { rowId: id, version: revision } };
  } catch (error) {
    if (error instanceof InputFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
