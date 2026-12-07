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
 * 优先使用后端返回的 `fieldLabel`，否则按本表列标题兜底，避免跨表引用露出原始字段 UUID。
 */
export function resolveBacklinkFieldLabel(
  fieldId: string,
  entries: readonly BaseRecordDetailFieldEntry[],
  fieldLabel?: string
): string {
  const trimmed = fieldLabel?.trim();
  if (trimmed) return trimmed;
  const matched = entries.find(entry => entry.column.id === fieldId);
  return matched ? matched.column.label : fieldId;
}
