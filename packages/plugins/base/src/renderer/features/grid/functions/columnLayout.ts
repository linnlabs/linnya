import { clamp } from '@linnya/foundation';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 行尾冻结操作列及表头最右槽位的固定预留宽度，出现行操作时不推动正文。 */
export const BASE_GRID_ACTION_COLUMN_WIDTH = 72;
export const DEFAULT_COLUMN_OVERSCAN = 3;
export const DEFAULT_COLUMN_FETCH_CHUNK_SIZE = 8;

const HORIZONTAL_CLIP_EPSILON_PX = 0.5;

export interface SplitGridColumnsResult {
  readonly frozenLeftColumn: BaseGridColumn | null;
  readonly scrollableColumns: readonly BaseGridColumn[];
  readonly frozenLeftWidth: number;
  readonly scrollableTotalWidth: number;
  readonly actionColumnWidth: number;
  /** 右侧列是否贴边固定；任务协作列较宽时不固定，避免遮挡相邻数据列。 */
  readonly isActionColumnSticky: boolean;
}

export interface HorizontalScrollMetricsInput {
  readonly frozenLeftWidth: number;
  readonly scrollableTotalWidth: number;
  readonly actionColumnWidth: number;
  readonly viewportWidth: number;
  readonly scrollLeft: number;
  readonly isActionColumnSticky?: boolean;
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
  actionColumnWidth: number = BASE_GRID_ACTION_COLUMN_WIDTH,
  isActionColumnSticky = true
): SplitGridColumnsResult {
  if (columns.length === 0) {
    return {
      frozenLeftColumn: null,
      scrollableColumns: [],
      frozenLeftWidth: 0,
      scrollableTotalWidth: 0,
      actionColumnWidth: 0,
      isActionColumnSticky,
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
    isActionColumnSticky,
  };
}

export function computeHorizontalScrollMetrics(
  input: HorizontalScrollMetricsInput
): HorizontalScrollMetrics {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const isActionColumnSticky = input.isActionColumnSticky ?? true;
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
    hasRightClip:
      isActionColumnSticky && canClip && scrollLeft < maxScrollLeft - HORIZONTAL_CLIP_EPSILON_PX,
  };
}

/**
 * 汇总当前需要向数据源请求的列集合（冻结首列 + 按列块对齐的滚动列范围）。
 * 按 8 列分块对齐后，宽表横滚不会每移 1 列就发一次碎请求，同时仍远小于整行百列传输。
 */
export function collectProjectedColumnIds(
  frozenLeftColumn: BaseGridColumn | null,
  scrollableColumns: readonly BaseGridColumn[],
  virtualScrollableIndices: readonly number[],
  chunkSize: number = DEFAULT_COLUMN_FETCH_CHUNK_SIZE
): readonly string[] {
  const result: string[] = [];
  if (frozenLeftColumn) {
    result.push(frozenLeftColumn.id);
  }
  if (scrollableColumns.length === 0 || virtualScrollableIndices.length === 0) {
    return result;
  }

  let minIndex = scrollableColumns.length - 1;
  let maxIndex = 0;
  for (const index of virtualScrollableIndices) {
    if (index < minIndex) minIndex = index;
    if (index > maxIndex) maxIndex = index;
  }

  const safeChunk = Math.max(1, Math.floor(chunkSize));
  const alignedStart = Math.max(0, Math.floor(minIndex / safeChunk) * safeChunk);
  const alignedEnd = Math.min(
    scrollableColumns.length - 1,
    (Math.floor(maxIndex / safeChunk) + 1) * safeChunk - 1
  );

  for (let index = alignedStart; index <= alignedEnd; index += 1) {
    result.push(scrollableColumns[index].id);
  }
  return result;
}

/**
 * 计算当前真正在左右冻结列之间可见的数据列 ID（不含屏外缓冲列），供数据就绪判断使用。
 */
export function collectVisibleColumnIds(
  frozenLeftColumn: BaseGridColumn | null,
  scrollableColumns: readonly BaseGridColumn[],
  frozenLeftWidth: number,
  actionColumnWidth: number,
  viewportWidth: number,
  scrollLeft: number
): readonly string[] {
  const result: string[] = [];
  if (frozenLeftColumn) {
    result.push(frozenLeftColumn.id);
  }
  if (scrollableColumns.length === 0 || viewportWidth <= 0) {
    return result;
  }

  const visibleStart = scrollLeft;
  const visibleEnd = Math.max(
    visibleStart,
    scrollLeft + Math.max(0, viewportWidth - frozenLeftWidth - actionColumnWidth)
  );
  let offset = 0;
  for (const column of scrollableColumns) {
    const colEnd = offset + column.width;
    if (colEnd > visibleStart && offset < visibleEnd) {
      result.push(column.id);
    }
    offset = colEnd;
    if (offset >= visibleEnd) break;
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
