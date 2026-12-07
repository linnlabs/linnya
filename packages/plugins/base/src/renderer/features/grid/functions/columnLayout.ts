import { clamp } from '@linnya/foundation';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 行尾冻结操作列及表头最右槽位的固定预留宽度，出现行操作时不推动正文。 */
export const BASE_GRID_ACTION_COLUMN_WIDTH = 72;
export const DEFAULT_COLUMN_OVERSCAN = 3;

const HORIZONTAL_CLIP_EPSILON_PX = 0.5;

export interface SplitGridColumnsResult {
  readonly frozenLeftColumn: BaseGridColumn | null;
  readonly scrollableColumns: readonly BaseGridColumn[];
  readonly frozenLeftWidth: number;
  readonly scrollableTotalWidth: number;
  readonly actionColumnWidth: number;
}

export interface HorizontalScrollMetricsInput {
  readonly frozenLeftWidth: number;
  readonly scrollableTotalWidth: number;
  readonly actionColumnWidth: number;
  readonly viewportWidth: number;
  readonly scrollLeft: number;
}

export interface HorizontalScrollMetrics {
  readonly totalContentWidth: number;
  readonly renderedRowWidth: number;
  readonly maxScrollLeft: number;
  readonly scrollLeft: number;
  /** 左侧冻结列下是否有滚动列内容被挡住。 */
  readonly hasLeftClip: boolean;
  /** 右侧冻结操作列下是否有滚动列内容被挡住。 */
  readonly hasRightClip: boolean;
}

export interface RevealColumnScrollInput {
  readonly columnIndex: number;
  readonly columns: readonly BaseGridColumn[];
  readonly frozenLeftWidth: number;
  readonly actionColumnWidth: number;
  readonly viewportWidth: number;
  readonly currentScrollLeft: number;
  readonly maxScrollLeft: number;
}

export function splitGridColumns(
  columns: readonly BaseGridColumn[],
  actionColumnWidth: number = BASE_GRID_ACTION_COLUMN_WIDTH
): SplitGridColumnsResult {
  if (columns.length === 0) {
    return {
      frozenLeftColumn: null,
      scrollableColumns: [],
      frozenLeftWidth: 0,
      scrollableTotalWidth: 0,
      actionColumnWidth: 0,
    };
  }

  const frozenLeftColumn = columns[0];
  const scrollableColumns = columns.slice(1);
  let scrollableTotalWidth = 0;
  for (const column of scrollableColumns) {
    scrollableTotalWidth += column.width;
  }

  return {
    frozenLeftColumn,
    scrollableColumns,
    frozenLeftWidth: frozenLeftColumn.width,
    scrollableTotalWidth,
    actionColumnWidth,
  };
}

export function computeHorizontalScrollMetrics(
  input: HorizontalScrollMetricsInput
): HorizontalScrollMetrics {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const totalContentWidth =
    input.frozenLeftWidth + input.scrollableTotalWidth + input.actionColumnWidth;
  const renderedRowWidth = Math.max(viewportWidth, totalContentWidth);
  const maxScrollLeft = Math.max(0, totalContentWidth - viewportWidth);
  const scrollLeft = clamp(input.scrollLeft, 0, maxScrollLeft);
  const canClip = input.scrollableTotalWidth > 0 && maxScrollLeft > HORIZONTAL_CLIP_EPSILON_PX;

  return {
    totalContentWidth,
    renderedRowWidth,
    maxScrollLeft,
    scrollLeft,
    hasLeftClip: canClip && scrollLeft > HORIZONTAL_CLIP_EPSILON_PX,
    hasRightClip: canClip && scrollLeft < maxScrollLeft - HORIZONTAL_CLIP_EPSILON_PX,
  };
}

/**
 * 汇总当前需要向数据源请求的列集合（冻结首列 + 横向虚拟窗口中的滚动列），
 * 宽表场景下只投影可见与缓冲列，避免整行百列传输与堆膨胀。
 */
export function collectProjectedColumnIds(
  frozenLeftColumn: BaseGridColumn | null,
  scrollableColumns: readonly BaseGridColumn[],
  virtualScrollableIndices: readonly number[]
): readonly string[] {
  const result: string[] = [];
  if (frozenLeftColumn) {
    result.push(frozenLeftColumn.id);
  }
  for (const scrollableIndex of virtualScrollableIndices) {
    const column = scrollableColumns[scrollableIndex];
    if (column) {
      result.push(column.id);
    }
  }
  return result;
}

/**
 * 计算把指定数据列滚入左右冻结列之间可视区所需的 scrollLeft。
 * 冻结首列（索引 0）始终可见，无需横向滚动。
 */
export function computeScrollLeftToRevealColumn(input: RevealColumnScrollInput): number {
  const {
    columnIndex,
    columns,
    frozenLeftWidth,
    actionColumnWidth,
    viewportWidth,
    currentScrollLeft,
    maxScrollLeft,
  } = input;

  if (columnIndex <= 0 || columnIndex >= columns.length || maxScrollLeft <= 0) {
    return clamp(currentScrollLeft, 0, maxScrollLeft);
  }

  let offsetInScrollable = 0;
  for (let i = 1; i < columnIndex; i += 1) {
    offsetInScrollable += columns[i].width;
  }
  const targetWidth = columns[columnIndex].width;
  const colLeft = frozenLeftWidth + offsetInScrollable;
  const colRight = colLeft + targetWidth;

  const visibleLeft = currentScrollLeft + frozenLeftWidth;
  const visibleRight = Math.max(visibleLeft, currentScrollLeft + viewportWidth - actionColumnWidth);

  if (colLeft < visibleLeft) {
    return clamp(colLeft - frozenLeftWidth, 0, maxScrollLeft);
  }
  if (colRight > visibleRight) {
    return clamp(colRight - Math.max(frozenLeftWidth, viewportWidth - actionColumnWidth), 0, maxScrollLeft);
  }
  return clamp(currentScrollLeft, 0, maxScrollLeft);
}
