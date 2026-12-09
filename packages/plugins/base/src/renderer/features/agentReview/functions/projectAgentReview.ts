import type {
  BaseAgentGroup,
  BaseAgentRecord,
} from '../../../../shared/features/agentReview/messages';
import type { BaseReviewTarget } from '../definitions/agentReview';

export function countAgentChanges(group: BaseAgentGroup) {
  const counts = { added: 0, updated: 0, deleted: 0, cells: 0 };
  for (const row of group.records) {
    counts[row.kind]++;
    counts.cells += row.cells.length;
  }
  return counts;
}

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
