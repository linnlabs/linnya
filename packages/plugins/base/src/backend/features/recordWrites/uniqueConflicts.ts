import { createRecordUniquePort } from '@plugin/backend/semanticFields';
import type { SemanticRecordChange, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { BaseLayout } from '../baseDocument/layout';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { recordTitle, titleField, untitledRecordName } from '../rowWindow/relationTitles';

/** 占用这个值的记录；单格写入把它交给界面，由界面按语言写说明并提供打开入口。 */
export function uniqueOccupant(
  records: SemanticRecordPort,
  layout: BaseLayout,
  conflictId: string
) {
  const row = records.read(conflictId);
  return {
    rowId: conflictId,
    title: (row && recordTitle(row, titleField(layout.columns))) ?? null,
  };
}

export function uniqueMessage(
  records: SemanticRecordPort,
  layout: BaseLayout,
  fieldId: string,
  conflictId: string
) {
  return occupiedMessage(layout, fieldId, uniqueOccupant(records, layout, conflictId));
}
function occupiedMessage(
  layout: BaseLayout,
  fieldId: string,
  { rowId: conflictId, title }: ReturnType<typeof uniqueOccupant>
) {
  const label = layout.columns.find(c => c.columnId === fieldId)?.label ?? fieldId;
  return `该值已用于“${title ?? untitledRecordName}”（记录 ID ${conflictId}），列“${label}”不允许重复。`;
}

export interface UniqueIssue {
  index: number;
  rowId?: string;
  fieldId: string;
  conflictId?: string;
  conflictIndex?: number;
  message: string;
}

/** 分段粘贴和批量恢复的每个输入都有正式行 ID，向界面交付可直接定位的冲突格。 */
export function conflictCells(issues: readonly UniqueIssue[]) {
  // 同一格可同时与表内和批内值重复，粘贴和恢复只需定位一次。
  const cells = new Map<string, { rowId: string; columnId: string }>();
  for (const { rowId, fieldId } of issues)
    if (rowId) cells.set(JSON.stringify([rowId, fieldId]), { rowId, columnId: fieldId });
  return [...cells.values()];
}

/** CSV 预检及批量失败定位。仅用于解释，写入仍由宿主的唯一键裁决。批内相同键的各行都列出。 */
export function uniqueIssues(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  layout: BaseLayout,
  changes: readonly SemanticRecordChange[],
  matchedField?: string,
  occupant = (id: string) => uniqueOccupant(runtime.access.records, layout, id)
) {
  const issues: UniqueIssue[] = [];
  const { records } = runtime.access;
  for (const column of layout.columns) {
    const fieldId = column.columnId;
    if (!column.unique || fieldId === matchedField) continue;
    const inputs = changes.flatMap<{ index: number; rowId: string | undefined; value: unknown }>(
      (change, index) => {
        if (change.kind === 'restore')
          return [{ index, rowId: change.id, value: records.read(change.id)?.values[fieldId] }];
        if (!('cells' in change) || !(fieldId in change.cells)) return [];
        return [
          {
            index,
            rowId: change.kind === 'set' ? change.id : undefined,
            value: change.cells[fieldId].value,
          },
        ];
      }
    );
    if (!inputs.length) continue;
    const hits = createRecordUniquePort(runtime.db, runtime.projectId, table).lookup(
      fieldId,
      inputs.map(input => input.value)
    );
    const first = new Map<string, number>();
    const reported = new Set<string>();
    function pair(i: number, j: number) {
      const { index, rowId } = inputs[i];
      const other = inputs[j];
      issues.push({
        index,
        rowId,
        fieldId,
        conflictId: other.rowId,
        conflictIndex: other.index,
        message: `第 ${index + 1} 项与第 ${other.index + 1} 项的值相同，列“${column.label ?? fieldId}”不允许重复。`,
      });
    }
    hits.forEach((hit, i) => {
      if (!hit) return;
      const { index, rowId } = inputs[i];
      if (hit.owner) {
        // 保留本行原值是合法更新。其他行撞上已有值后仍要参加文件内判重。
        if (hit.owner.id === rowId) return;
        issues.push({
          index,
          rowId,
          fieldId,
          conflictId: hit.owner.id,
          message: occupiedMessage(layout, fieldId, occupant(hit.owner.id)),
        });
      }
      const prior = first.get(hit.key);
      if (prior === undefined) first.set(hit.key, i);
      else {
        if (!reported.has(hit.key)) pair(prior, i);
        reported.add(hit.key);
        pair(i, prior);
      }
    });
  }
  return issues;
}
