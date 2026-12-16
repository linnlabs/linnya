import type { BaseView } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';

export interface GridColumnVisibilityEntry {
  readonly column: BaseGridColumn;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly visibleIndex: number;
}

/**
 * 写回视图的一列：只带视图里本来存着的宽度。没存宽度的列按类型和格式推导默认宽，
 * 拖序、隐藏、恢复别的列时不能把推导值写进去，否则这一列以后换格式也不再变宽。
 */
export function storedColumnSlot(column: BaseGridColumn): BaseView['visibleColumns'][number] {
  return column.storedWidth === undefined
    ? { columnId: column.id }
    : { columnId: column.id, width: column.storedWidth };
}

function toVisibleColumnsLayout(
  ids: readonly string[],
  colById: ReadonlyMap<string, BaseGridColumn>
): BaseView['visibleColumns'] {
  const out: { readonly columnId: string; readonly width?: number }[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    const col = colById.get(id);
    if (!col) continue;
    seen.add(id);
    out.push(storedColumnSlot(col));
  }
  return out;
}

/**
 * 将全部列与当前可见列顺序投影为“显示的列”面板条目：可见列在前且保留顺序，隐藏列跟在后面；
 * 标题列（首位可见列）固定不可隐藏与不可挪动。
 */
export function buildColumnVisibilityList(
  allColumns: readonly BaseGridColumn[],
  visibleColumnIds: readonly string[]
): readonly GridColumnVisibilityEntry[] {
  const colById = new Map(allColumns.map(col => [col.id, col]));
  const visibleSet = new Set<string>();
  const orderedVisible: BaseGridColumn[] = [];
  for (const id of visibleColumnIds) {
    if (visibleSet.has(id)) continue;
    const col = colById.get(id);
    if (!col) continue;
    visibleSet.add(id);
    orderedVisible.push(col);
  }
  if (orderedVisible.length === 0 && allColumns.length > 0) {
    visibleSet.add(allColumns[0].id);
    orderedVisible.push(allColumns[0]);
  }
  const hidden = allColumns.filter(col => !visibleSet.has(col.id));
  const titleId = orderedVisible[0]?.id;

  return [
    ...orderedVisible.map((column, visibleIndex) => ({
      column,
      visible: true,
      locked: column.id === titleId,
      visibleIndex,
    })),
    ...hidden.map(column => ({
      column,
      visible: false,
      locked: false,
      visibleIndex: -1,
    })),
  ];
}

/**
 * 切换指定列的显示/隐藏状态，输出符合 `BaseView['visibleColumns']` 合同的新列配置；
 * 若试图隐藏标题列或最后一列则返回 `null`。
 */
export function toggleVisibleColumnInLayout(
  allColumns: readonly BaseGridColumn[],
  visibleColumnIds: readonly string[],
  targetColumnId: string
): BaseView['visibleColumns'] | null {
  const colById = new Map(allColumns.map(col => [col.id, col]));
  if (!colById.has(targetColumnId)) return null;
  const entries = buildColumnVisibilityList(allColumns, visibleColumnIds);
  const currentVisibleIds = entries.filter(e => e.visible).map(e => e.column.id);
  const isCurrentlyVisible = currentVisibleIds.includes(targetColumnId);

  if (isCurrentlyVisible) {
    if (currentVisibleIds[0] === targetColumnId || currentVisibleIds.length <= 1) {
      return null;
    }
    const nextIds = currentVisibleIds.filter(id => id !== targetColumnId);
    return toVisibleColumnsLayout(nextIds, colById);
  }

  return toVisibleColumnsLayout([...currentVisibleIds, targetColumnId], colById);
}

/**
 * 调整非标题可见列在“显示的列”面板中的顺序；标题列始终保持在索引 0。
 */
export function reorderVisibleColumnInLayout(
  allColumns: readonly BaseGridColumn[],
  visibleColumnIds: readonly string[],
  draggedColumnId: string,
  targetColumnId: string,
  placement: 'before' | 'after'
): BaseView['visibleColumns'] | null {
  if (draggedColumnId === targetColumnId) return null;
  const colById = new Map(allColumns.map(col => [col.id, col]));
  const entries = buildColumnVisibilityList(allColumns, visibleColumnIds);
  const currentVisibleIds = entries.filter(e => e.visible).map(e => e.column.id);
  const fromIdx = currentVisibleIds.indexOf(draggedColumnId);
  const targetIdx = currentVisibleIds.indexOf(targetColumnId);
  if (fromIdx <= 0 || targetIdx < 0) return null;

  const remaining = currentVisibleIds.filter(id => id !== draggedColumnId);
  const newTargetIdx = remaining.indexOf(targetColumnId);
  if (newTargetIdx < 0) return null;
  let insertAt = placement === 'before' ? newTargetIdx : newTargetIdx + 1;
  // 首列标题列固定在位置 0，禁止拖到它前面。
  if (insertAt < 1) insertAt = 1;
  const nextIds = [...remaining.slice(0, insertAt), draggedColumnId, ...remaining.slice(insertAt)];
  if (nextIds.every((id, idx) => id === currentVisibleIds[idx])) return null;
  return toVisibleColumnsLayout(nextIds, colById);
}

/**
 * 恢复全部隐藏列并保留现有可见列的相对顺序。
 */
export function showAllColumnsInLayout(
  allColumns: readonly BaseGridColumn[],
  visibleColumnIds: readonly string[]
): BaseView['visibleColumns'] | null {
  const colById = new Map(allColumns.map(col => [col.id, col]));
  const entries = buildColumnVisibilityList(allColumns, visibleColumnIds);
  if (entries.every(entry => entry.visible)) return null;
  return toVisibleColumnsLayout(
    entries.map(entry => entry.column.id),
    colById
  );
}
