import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseRowsFor } from '../rowWindow/runtime';
import type { BaseRowEditReceipt, BaseCellWrite } from '../../../shared/definitions/rowWindow';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { positionsAfter } from './rowPlacement';

export function moveBoardCard(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  request: BaseCellWrite & { afterRowId: string | null }
): BaseRowEditReceipt {
  const { containerId, rowId, columnId, expectedVersion, value, afterRowId } = request;
  try {
    return createWorkspaceWriteTransaction(db, () => {
      const layout = runtime.layoutFor(containerId);
      const col = layout.columns.find(c => c.columnId === columnId);
      if (col?.type !== 'select' && col?.type !== 'status')
        throw new InputFailure('invalid_lane', '看板须按单选或状态列分列。');
      const { records } = runtime.access;
      const [positionKey] = positionsAfter(records, containerId, afterRowId, new Set([rowId]));
      const change = createChangePreparation(
        runtime,
        containerId,
        layout
      )({ op: 'set', rowId, revision: expectedVersion, cells: { [columnId]: value } });
      // 相同值可能保留行版本。用写回回执定位，第二笔失败必须抛出以回滚整次拖动。
      const set = records.write(change);
      if (set.kind !== 'written') throw new InputFailure(set.kind, `分列更新失败：${set.kind}`);
      const move = records.write({
        kind: 'move',
        id: rowId,
        expectedRevision: set.receipt.revision,
        positionKey,
      });
      if (move.kind !== 'written') throw new InputFailure(move.kind, `卡片落位失败：${move.kind}`);
      return { ok: true as const, result: { rowId, version: move.receipt.revision } };
    })();
  } catch (error) {
    if (error instanceof InputFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
