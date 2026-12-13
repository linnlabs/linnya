import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseRowsFor } from '../rowWindow/runtime';
import type { BaseRowEditReceipt, BaseCellWrite } from '../../../shared/definitions/rowWindow';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { recordTitle, titleField } from '../rowWindow/relationTitles';
import { positionsAfter } from './rowPlacement';
import { endClaimByStatusEdit } from '../tasks/statusEdit';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import type { BaseLayout } from '../baseDocument/layout';

/** 泳道值只能是该列的一个选项 ID 或空（未设置泳道）；结束领取的路径不经通用写入准备，在这里校验。 */
function requireLaneOption(col: BaseLayout['columns'][number], value: unknown) {
  if (value === null) return null;
  if (typeof value === 'string' && col.options?.some(option => option.id === value)) return value;
  throw new InputFailure('invalid_value', '目标泳道不是该列的选项。');
}

export function moveBoardCard(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  request: BaseCellWrite & { afterRowId: string | null },
  /** 拖到别的泳道会结束对话领取时，Renderer 已凭这次拖动取得宿主授权，并带来同一份结束选项。 */
  claim?: { readonly event: unknown; readonly claimEnd: BaseClaimEndOptions }
): BaseRowEditReceipt {
  const { containerId, rowId, columnId, expectedVersion, value, afterRowId } = request;
  try {
    return createWorkspaceWriteTransaction(db, () => {
      const layout = runtime.layoutFor(containerId);
      const col = layout.columns.find(c => c.columnId === columnId);
      if (col?.type !== 'select' && col?.type !== 'status')
        throw new InputFailure('invalid_lane', '看板须按单选或状态列分列。');
      const { records } = runtime.access;
      const row = claim ? records.read(rowId) : null;
      const [positionKey] = positionsAfter(records, containerId, afterRowId, new Set([rowId]));
      // 相同值可能保留行版本。用写回回执定位，第二笔失败必须抛出以回滚整次拖动。
      const set = claim
        ? endClaimByStatusEdit(
            db,
            records,
            claim.event,
            {
              containerId,
              rowId,
              expectedRevision: expectedVersion,
              columnId,
              title: row ? recordTitle(row, titleField(layout.columns)) : undefined,
              value: requireLaneOption(col, value),
              label: col.options?.find(option => option.id === value)?.name,
            },
            claim.claimEnd
          )
        : records.write(
            createChangePreparation(
              runtime,
              containerId,
              layout
            )({ op: 'set', rowId, revision: expectedVersion, cells: { [columnId]: value } })
          );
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
