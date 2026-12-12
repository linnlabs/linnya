import type {
  BaseAgentGroup,
  BaseAgentRecord,
} from '../../../../shared/features/agentReview/messages';

import type { RecordChange } from '../definitions/recordChange';

export function mergeReviewRecords(
  existing: readonly BaseAgentRecord[],
  changes: readonly RecordChange[],
  version: number
): BaseAgentRecord[] {
  const records = new Map(existing.map(row => [row.rowId, row]));
  for (const change of changes) {
    const previous = records.get(change.rowId);
    if (previous?.kind === 'added' && change.kind === 'deleted') {
      records.delete(change.rowId);
      continue;
    }
    const kind = previous?.kind === 'added' ? 'added' : change.kind;
    const cells = new Map(
      kind === 'updated' ? previous?.cells.map(cell => [cell.columnId, cell]) : undefined
    );
    if (kind === 'updated') {
      for (const cell of change.cells)
        cells.set(cell.columnId, { ...cell, version, viewed: false });
    }
    records.set(change.rowId, {
      ...change,
      kind,
      cells: [...cells.values()],
      version,
      viewed: false,
    });
  }
  return [...records.values()];
}

export function markReviewViewed(
  group: BaseAgentGroup,
  input: {
    rowId: string;
    columnId?: string;
    version: number;
  }
): BaseAgentGroup | null {
  const row = group.records.find(record => record.rowId === input.rowId);
  if (!row) return null;
  const viewed =
    row.viewed ||
    (row.kind !== 'updated' && input.columnId === undefined && row.version <= input.version);
  let changed = viewed !== row.viewed;
  const cells = row.cells.map(cell => {
    if (
      cell.viewed ||
      cell.version > input.version ||
      (input.columnId !== undefined && input.columnId !== cell.columnId)
    )
      return cell;
    changed = true;
    return { ...cell, viewed: true };
  });
  return changed
    ? {
        ...group,
        records: group.records.map(record => (record === row ? { ...row, viewed, cells } : record)),
      }
    : null;
}
