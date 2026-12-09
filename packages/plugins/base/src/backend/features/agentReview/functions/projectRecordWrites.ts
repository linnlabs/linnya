import { isDeepStrictEqual } from 'node:util';
import type {
  SemanticRecord,
  SemanticRecordChange,
  SemanticRecordWriteReceipt,
} from '@plugin/backend/semanticRecords';
import type { ChangedRecord, ReviewWrite } from '../definitions/recordChange';

export function reviewBeforeIds(changes: readonly SemanticRecordChange[]) {
  const ids = new Set<string>();
  for (const change of changes) {
    if (change.kind === 'set' || change.kind === 'trash') ids.add(change.id);
  }
  return ids;
}

export function collectReviewWrites(
  changes: readonly SemanticRecordChange[],
  receipts: readonly SemanticRecordWriteReceipt[]
) {
  const observed = new Map<string, ReviewWrite>();
  // 同一次原子提交只看该格的最终状态，不把中间写入或重复行计入多次。
  changes.forEach((change, index) => {
    if (change.kind !== 'create' && change.kind !== 'set' && change.kind !== 'trash') return;
    const { id } = receipts[index];
    const entry = observed.get(id) ?? { id, created: false, fields: new Set<string>() };
    if (change.kind === 'create') entry.created = true;
    if (change.kind === 'set') {
      for (const [field, cell] of Object.entries(change.cells)) {
        if (!cell.source) entry.fields.add(field);
      }
    }
    observed.set(id, entry);
  });
  return observed.values();
}

export function projectRecordWrite(
  write: ReviewWrite,
  before: SemanticRecord | null | undefined,
  after: SemanticRecord | null
): ChangedRecord | null {
  if (!after) return null;
  if (write.created && !after.inTrash) return { row: after, kind: 'added', fields: [] };
  if (before && !before.inTrash && after.inTrash)
    return { row: after, kind: 'deleted', fields: [] };
  if (!before || after.inTrash) return null;
  const fields = [...write.fields].filter(
    id => !isDeepStrictEqual(before.values[id], after.values[id])
  );
  return fields.length ? { row: after, kind: 'updated', fields } : null;
}

export function projectCopiedCells(
  rows: Iterable<SemanticRecord>,
  columnId: string
): ChangedRecord[] {
  const changes: ChangedRecord[] = [];
  for (const row of rows) {
    if (row.values[columnId] !== undefined)
      changes.push({ row, kind: 'updated', fields: [columnId] });
  }
  return changes;
}
