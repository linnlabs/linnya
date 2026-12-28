const GROUPED_GRID_MOVE_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'] as const;

export type GroupedGridMoveKey = (typeof GROUPED_GRID_MOVE_KEYS)[number];

export function isGroupedGridMoveKey(key: string): key is GroupedGridMoveKey {
  return GROUPED_GRID_MOVE_KEYS.some(moveKey => moveKey === key);
}

/** 内置图标网格的列数；别的网格自己传列数。 */
export const GROUPED_GRID_COLUMNS = 8;

function totalCount(groups: readonly (readonly unknown[])[]): number {
  let total = 0;
  for (const group of groups) total += group.length;
  return total;
}

function startIndexOfGroup(groups: readonly (readonly unknown[])[], groupIndex: number): number {
  let start = 0;
  for (let index = 0; index < groupIndex; index += 1) start += groups[index]?.length ?? 0;
  return start;
}

/**
 * 分组网格里的键盘移动，返回平铺后的格子下标。
 * 左右逐个走；上下按同一列走到上一行/下一行；跨组时落到相邻组最近一行的同一列，
 * 那行不够长就落到该行最后一个；Home/End 到整个网格的头尾。
 */
export function moveInGroupedGrid(
  groups: readonly (readonly unknown[])[],
  currentIndex: number,
  key: GroupedGridMoveKey,
  columns = GROUPED_GRID_COLUMNS,
): number {
  const nonEmpty = groups.filter(group => group.length > 0);
  const total = totalCount(nonEmpty);
  if (total === 0) return 0;
  const current = Math.min(total - 1, Math.max(0, currentIndex));

  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowLeft') return Math.max(0, current - 1);
  if (key === 'ArrowRight') return Math.min(total - 1, current + 1);

  let groupIndex = 0;
  let offset = current;
  while (groupIndex < nonEmpty.length - 1 && offset >= (nonEmpty[groupIndex]?.length ?? 0)) {
    offset -= nonEmpty[groupIndex]?.length ?? 0;
    groupIndex += 1;
  }
  const group = nonEmpty[groupIndex] ?? [];
  const row = Math.floor(offset / columns);
  const column = offset % columns;
  const lastRow = Math.floor((group.length - 1) / columns);

  if (key === 'ArrowUp') {
    if (row > 0) {
      const previousRowStart = (row - 1) * columns;
      const previousRowLength = Math.min(columns, group.length - previousRowStart);
      return startIndexOfGroup(nonEmpty, groupIndex) + previousRowStart + Math.min(column, previousRowLength - 1);
    }
    if (groupIndex === 0) return current;
    const previousGroup = nonEmpty[groupIndex - 1] ?? [];
    const previousLastRowStart = Math.floor((previousGroup.length - 1) / columns) * columns;
    const previousLastRowLength = previousGroup.length - previousLastRowStart;
    return startIndexOfGroup(nonEmpty, groupIndex - 1)
      + previousLastRowStart
      + Math.min(column, previousLastRowLength - 1);
  }

  // ArrowDown
  if (row < lastRow) {
    const nextRowStart = (row + 1) * columns;
    return startIndexOfGroup(nonEmpty, groupIndex) + nextRowStart + Math.min(column, group.length - nextRowStart - 1);
  }
  if (groupIndex === nonEmpty.length - 1) return current;
  const nextGroup = nonEmpty[groupIndex + 1] ?? [];
  const nextFirstRowLength = Math.min(columns, nextGroup.length);
  return startIndexOfGroup(nonEmpty, groupIndex + 1) + Math.min(column, nextFirstRowLength - 1);
}
