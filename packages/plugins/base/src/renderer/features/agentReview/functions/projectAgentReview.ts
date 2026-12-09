import type { BaseAgentGroup } from '../../../../shared/features/agentReview/messages';
import type { BaseReviewTarget } from '../definitions/agentReview';

export function countAgentChanges(group: BaseAgentGroup) {
  const counts = { added: 0, updated: 0, deleted: 0, cells: 0 };
  for (const row of group.records) {
    counts[row.kind]++;
    counts.cells += row.cells.length;
  }
  return counts;
}

export function reviewTargets(group: BaseAgentGroup | undefined): BaseReviewTarget[] {
  return (
    group?.records.flatMap<BaseReviewTarget>(({ kind, rowId, cells }) =>
      kind === 'updated'
        ? cells.map(({ columnId }) => ({ kind, rowId, columnId }))
        : [{ kind, rowId }]
    ) ?? []
  );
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

export function unreadCellTimes(group: BaseAgentGroup | undefined) {
  const rows = new Map<string, ReadonlyMap<string, number>>();
  for (const row of group?.records ?? []) {
    const unread = row.cells.filter(cell => !cell.viewed);
    if (unread.length)
      rows.set(row.rowId, new Map(unread.map(cell => [cell.columnId, cell.writtenAt])));
  }
  return rows;
}
