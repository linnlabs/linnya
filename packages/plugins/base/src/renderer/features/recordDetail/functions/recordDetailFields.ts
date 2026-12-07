import type { BaseGridColumn } from '../../grid';
import type { BaseRecordDetailFieldEntry } from '../definitions/recordDetailTypes';

/**
 * 合并可见列与隐藏列（按可见列在先、隐藏列在后且按 `id` 去重），保证详情面板完整展示全部列。
 */
export function mergeAllDetailColumns(
  visibleColumns: readonly BaseGridColumn[],
  hiddenColumns: readonly BaseGridColumn[] = []
): readonly BaseRecordDetailFieldEntry[] {
  const seen = new Set<string>();
  const merged: BaseRecordDetailFieldEntry[] = [];
  for (const column of visibleColumns) {
    if (seen.has(column.id)) continue;
    seen.add(column.id);
    merged.push({ column, hidden: false });
  }
  for (const column of hiddenColumns) {
    if (seen.has(column.id)) continue;
    seen.add(column.id);
    merged.push({ column, hidden: true });
  }
  return merged;
}

/**
 * 拆分顶部标题列（首列）与下方字段区列清单。
 */
export function splitDetailTitleAndFields(entries: readonly BaseRecordDetailFieldEntry[]): {
  readonly titleEntry: BaseRecordDetailFieldEntry | null;
  readonly fieldEntries: readonly BaseRecordDetailFieldEntry[];
} {
  if (entries.length === 0) {
    return { titleEntry: null, fieldEntries: [] };
  }
  return {
    titleEntry: entries[0],
    fieldEntries: entries.slice(1),
  };
}

/**
 * 将反查条目中的字段 ID 尽量解析为本表列标题；跨表字段回退为原字段 ID。
 */
export function resolveBacklinkFieldLabel(
  fieldId: string,
  entries: readonly BaseRecordDetailFieldEntry[]
): string {
  const matched = entries.find(entry => entry.column.id === fieldId);
  return matched ? matched.column.label : fieldId;
}
