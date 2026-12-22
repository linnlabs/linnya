import { isDeepStrictEqual } from 'node:util';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';

export interface ExpectedCell {
  readonly columnId: string;
  readonly expectedValue?: JsonValue;
}

/**
 * 撤销和重做写回时，行版本可能因为系统列补值、复制列、改型或同一行另一格被别人修改而增加。
 * 只有行版本不同、这一行提交的每一格都带期望值，且每一格现在的值都仍等于那个值，
 * 才说明这些格没被别人动过，改用当前版本写入；否则保留提交的版本，让记录层照旧报版本冲突。
 */
export function resolveExpectedRevision(
  records: SemanticRecordPort,
  rowId: string,
  submittedRevision: number,
  cells: readonly ExpectedCell[]
): number {
  const row = records.read(rowId);
  if (!row || row.revision === submittedRevision || !cells.length) return submittedRevision;
  for (const cell of cells) {
    if (cell.expectedValue === undefined) return submittedRevision;
    const current = JsonValueSchema.parse(row.values[cell.columnId] ?? null);
    if (!isDeepStrictEqual(current, cell.expectedValue)) return submittedRevision;
  }
  return row.revision;
}
