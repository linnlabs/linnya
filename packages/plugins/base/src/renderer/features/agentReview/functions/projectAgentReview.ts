import type {
  BaseAgentGroupSummary,
  BaseAgentRecord,
} from '../../../../shared/features/agentReview/messages';
import type { BaseReviewTarget } from '../definitions/agentReview';

export function projectReviewRecords(
  records: readonly BaseAgentRecord[],
  orderedRowIds: readonly string[],
  columnIds: readonly string[]
) {
  const rows = new Map(records.map(row => [row.rowId, row]));
  const ranks = new Map(columnIds.map((id, index) => [id, index]));
  const visible: BaseAgentRecord[] = [],
    hidden: BaseAgentRecord[] = [];
  for (const id of orderedRowIds) {
    const row = rows.get(id);
    if (!row) continue;
    rows.delete(id);
    if (row.kind !== 'updated') {
      visible.push(row);
      continue;
    }
    const shown = row.cells.flatMap(cell => {
      const rank = ranks.get(cell.columnId);
      return rank === undefined ? [] : [{ cell, rank }];
    });
    const unseen = row.cells.filter(cell => !ranks.has(cell.columnId));
    if (shown.length)
      visible.push({
        ...row,
        cells: shown.sort((a, b) => a.rank - b.rank).map(({ cell }) => cell),
      });
    if (unseen.length) hidden.push({ ...row, cells: unseen });
  }
  for (const row of rows.values()) hidden.push(row);
  return { visible, hidden };
}

export function reviewTargets(records: readonly BaseAgentRecord[]): BaseReviewTarget[] {
  return records.flatMap<BaseReviewTarget>(({ kind, rowId, cells }) =>
    kind === 'updated'
      ? cells.map(({ columnId }) => ({ kind, rowId, columnId }))
      : [{ kind, rowId }]
  );
}

/** 一组改动的审阅目标总数，与 reviewTargets 同一口径：修改按格子算，新增、删除按行算。 */
export function groupTargetCount({ counts }: BaseAgentGroupSummary) {
  return counts.added + counts.deleted + counts.cells;
}

export function targetIndex(targets: readonly BaseReviewTarget[], focus: BaseReviewTarget | null) {
  return focus
    ? targets.findIndex(
        target =>
          target.kind === focus.kind &&
          target.rowId === focus.rowId &&
          target.columnId === focus.columnId
      )
    : -1;
}
