import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { BaseRowsFor } from '../rowWindow/runtime';
import type { BaseRowEditReceipt, BaseCellWrite } from '../../../shared/definitions/rowWindow';
import { createChangePreparation, InputFailure } from '../recordWrites/prepareChange';
import { recordTitle, titleField } from '../rowWindow/relationTitles';
import { positionsAfter } from './rowPlacement';
import { endClaimByStatusEdit } from '../tasks/statusEdit';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import { uniqueMessage, uniqueOccupant } from '../recordWrites/uniqueConflicts';
import { resolveExpectedRevision } from './resolveExpectedRevision';

export function moveBoardCard(
  db: PluginSqliteDatabasePort,
  runtime: ReturnType<BaseRowsFor>,
  request: BaseCellWrite & { afterRowId: string | null; expectedValue?: BaseCellWrite['value'] },
  /** 拖到别的泳道会结束对话领取时，Renderer 已凭这次拖动取得宿主授权，并带来同一份结束选项。 */
  claim?: { readonly event: unknown; readonly claimEnd: BaseClaimEndOptions }
): BaseRowEditReceipt {
  const { containerId, rowId, columnId, expectedVersion, value, afterRowId, expectedValue } =
    request;
  try {
    return createWorkspaceWriteTransaction(db, () => {
      const layout = runtime.layoutFor(containerId);
      const col = layout.columns.find(c => c.columnId === columnId);
      if (col?.type !== 'select' && col?.type !== 'status')
        throw new InputFailure('invalid_lane', '看板须按单选或状态列分列。');
      const { records } = runtime.access;
      const revision = resolveExpectedRevision(records, rowId, expectedVersion, [
        { columnId, expectedValue },
      ]);
      let ending: { title?: string } | undefined;
      // 同类别拖动和无领取者的行都只改值，不能由是否带授权来判断是否需要结束领取。
      const change = createChangePreparation(
        runtime,
        containerId,
        layout,
        claim &&
          (row => {
            ending = { title: recordTitle(row, titleField(layout.columns)) };
          })
      )({ op: 'set', rowId, revision, cells: { [columnId]: value } });
      if (change.kind !== 'set') throw new Error('看板移动需要修改记录。');
      const [positionKey] = positionsAfter(records, containerId, afterRowId, new Set([rowId]));
      const set =
        ending && claim
          ? endClaimByStatusEdit(
              db,
              records,
              claim.event,
              {
                containerId,
                rowId,
                expectedRevision: revision,
                cells: change.cells,
                title: ending.title,
                label: col.options?.find(option => option.id === change.cells[columnId].value)
                  ?.name,
              },
              claim.claimEnd
            )
          : records.write(change);
      if (set.kind === 'unique_conflict')
        return {
          ok: false as const,
          code: set.kind,
          message: uniqueMessage(records, layout, set.fieldId, set.conflictId),
          conflict: uniqueOccupant(records, layout, set.conflictId),
        };
      if (set.kind !== 'written') throw new InputFailure(set.kind, `分列更新失败（${set.kind}）。`);
      const move = records.write({
        kind: 'move',
        id: rowId,
        expectedRevision: set.receipt.revision,
        positionKey,
      });
      if (move.kind !== 'written') throw new InputFailure(move.kind, `卡片移动失败（${move.kind}）。`);
      return { ok: true as const, result: { rowId, version: move.receipt.revision } };
    })();
  } catch (error) {
    if (error instanceof InputFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
