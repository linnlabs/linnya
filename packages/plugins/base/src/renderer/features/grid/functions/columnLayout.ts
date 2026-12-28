import { clamp } from '@linnya/foundation';
import type { BaseGridColumn } from '../definitions/gridTypes';

/**
 * 行号固定格最窄宽度：放得下 4 位题注字号行号，以及居中的 14px 勾选框与叠在左侧的拖动手柄
 * （手柄底色块 12px + 左右各约 3px 间距，不推开数字与勾选框）。
 */
const ROW_NUMBER_MIN_WIDTH = 52;
/** 最窄宽度能放下的行号位数；超出后每多一位加宽一档。 */
const ROW_NUMBER_MIN_WIDTH_DIGITS = 4;
/** 每多一位行号加宽的像素：题注字号等宽数字约 6.5px，取 8px 让左侧手柄与数字的间距不随位数变窄。 */
const ROW_NUMBER_EXTRA_DIGIT_WIDTH = 8;

/**
 * 按当前视图最大行号计算行号固定格宽度。
 * 行号按视图内全部记录连续编号（分组时也不重排），所以传记录总数；4 位以内保持最窄宽度，
 * 避免普通表因为记录数跨过 10、100 时列宽来回跳。
 */
export function resolveRowNumberColumnWidth(maxRowNumber: number): number {
  const digits = String(Math.max(1, Math.floor(maxRowNumber))).length;
  const extraDigits = Math.max(0, digits - ROW_NUMBER_MIN_WIDTH_DIGITS);
  return ROW_NUMBER_MIN_WIDTH + extraDigits * ROW_NUMBER_EXTRA_DIGIT_WIDTH;
}

/** 记录数不超过 4 位时的行号固定格宽度。 */
export const BASE_GRID_ROW_NUMBER_COLUMN_WIDTH = resolveRowNumberColumnWidth(1);
/** 紧跟最后一个数据列之后的窄「＋」列宽（随横向滚动移动，不固定贴在窗口右沿）。 */
export const BASE_GRID_ACTION_COLUMN_WIDTH = 44;
/**
 * 冻结列生效后至少为右侧可滚动区保留的可视宽度。
 * 窗口变窄或分屏时，若不按视口宽度收敛实际固定列，冻结区会盖满整个表格甚至把最右侧的冻结列挤出视口，
 * 既看不到后续滚动列，也点不到列头取消冻结。
 */
export const BASE_GRID_MIN_SCROLLABLE_VIEWPORT_WIDTH = 200;
export const DEFAULT_COLUMN_OVERSCAN = 3;
export const DEFAULT_COLUMN_FETCH_CHUNK_SIZE = 8;

const HORIZONTAL_CLIP_EPSILON_PX = 0.5;

export interface SplitGridColumnsResult {
  /** 兼容单列冻结调用方的首列引用（等同 frozenLeftColumns[0] ?? null）。 */
  readonly frozenLeftColumn: BaseGridColumn | null;
  /** 当前视口实际固定在左侧的可见数据列（连标题列都放不下时为空数组，只固定行号列）。 */
  readonly frozenLeftColumns: readonly BaseGridColumn[];
  /** 每条冻结数据列相对于视口左沿的 sticky left 偏移（含行号列宽）。 */
  readonly frozenLeftOffsets: readonly number[];
  readonly scrollableColumns: readonly BaseGridColumn[];
  /** 最左侧行号固定格宽（空表时为 0）。 */
  readonly rowNumberColumnWidth: number;
  /** 左侧全部冻结数据列宽度之和。 */
  readonly frozenLeftWidth: number;
  /** 左侧固定区总宽（行号列 + 全部冻结数据列）。 */
  readonly pinnedLeftWidth: number;
  readonly scrollableTotalWidth: number;
  /** 紧跟最后一个数据列之后的窄「＋」列宽。 */
  readonly addColumnWidth: number;
  /** 任务表“执行与审核”列宽（位于「＋」列之后）；普通表为 0。 */
  readonly taskColumnWidth: number;
  /** 尾部非数据列总宽（addColumnWidth + taskColumnWidth）。 */
  readonly actionColumnWidth: number;
  /** 右侧列是否贴边固定；默认取消右侧固定操作列。 */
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
  /**
   * 行号列、全部数据列与尾部操作列之和。行、表头与表尾按这个宽度排版，再用 CSS `min-width: 100%`
   * 铺满更宽的视口；不能把量到的视口宽写回行宽，否则容器变窄的那几帧行比容器宽，横向滚动条会闪现。
   */
  readonly totalContentWidth: number;
  readonly maxScrollLeft: number;
  readonly scrollLeft: number;
  /** 左侧冻结列下是否有滚动列内容被挡住。 */
  readonly hasLeftClip: boolean;
  /** 右侧固定列下是否有滚动列内容被挡住（非固定时恒为 false）。 */
  readonly hasRightClip: boolean;
}

export interface RevealColumnScrollInput {
  readonly columnIndex: number;
  readonly columns: readonly BaseGridColumn[];
  readonly frozenLeftWidth: number;
  readonly frozenColumnCount?: number;
  readonly actionColumnWidth: number;
  readonly viewportWidth: number;
  readonly currentScrollLeft: number;
  readonly maxScrollLeft: number;
}

/**
 * 按表格当前可视宽度计算实际固定在左侧的数据列数。
 * 规则：
 * - 用户保存的冻结列数不动；此处只从左往右取放得下的前缀列，窗口变宽后自动恢复。
 * - 固定区（行号列 + 冻结数据列）之后至少为可滚动区保留 BASE_GRID_MIN_SCROLLABLE_VIEWPORT_WIDTH（200px）。
 * - 连标题列都放不下时返回 0，只固定行号列，所有数据列按原顺序滚动。
 * - 未传入有效正数视口宽度时（如首次挂载前或未提供视口宽度的调用方），按保存的冻结数生效。
 */
export function resolveEffectiveFrozenColumnCount(input: {
  readonly columns: readonly BaseGridColumn[];
  readonly requestedFrozenCount?: number;
  readonly rowNumberColumnWidth: number;
  readonly viewportWidth?: number;
  readonly minScrollableWidth?: number;
}): number {
  const { columns, requestedFrozenCount, rowNumberColumnWidth, viewportWidth } = input;
  if (columns.length === 0) return 0;

  const rawFrozen =
    typeof requestedFrozenCount === 'number' && Number.isFinite(requestedFrozenCount)
      ? Math.floor(requestedFrozenCount)
      : 1;
  const savedFrozenCount = clamp(rawFrozen, 1, columns.length);

  if (typeof viewportWidth !== 'number' || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return savedFrozenCount;
  }

  const minScrollable = Math.max(
    0,
    input.minScrollableWidth ?? BASE_GRID_MIN_SCROLLABLE_VIEWPORT_WIDTH
  );
  const maxFrozenDataWidth = viewportWidth - Math.max(0, rowNumberColumnWidth) - minScrollable;
  if (maxFrozenDataWidth <= 0) {
    return 0;
  }

  let usedWidth = 0;
  let fitted = 0;
  for (let i = 0; i < savedFrozenCount; i += 1) {
    const columnWidth = columns[i].width;
    if (usedWidth + columnWidth > maxFrozenDataWidth) {
      break;
    }
    usedWidth += columnWidth;
    fitted += 1;
  }
  return fitted;
}

export function splitGridColumns(
  columns: readonly BaseGridColumn[],
  addColumnWidth: number = BASE_GRID_ACTION_COLUMN_WIDTH,
  taskColumnWidth = 0,
  isActionColumnSticky = false,
  rowNumberColumnWidth: number = BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
  frozenColumnCount?: number,
  viewportWidth?: number
): SplitGridColumnsResult {
  if (columns.length === 0) {
    return {
      frozenLeftColumn: null,
      frozenLeftColumns: [],
      frozenLeftOffsets: [],
      scrollableColumns: [],
      rowNumberColumnWidth: 0,
      frozenLeftWidth: 0,
      pinnedLeftWidth: 0,
      scrollableTotalWidth: 0,
      addColumnWidth: 0,
      taskColumnWidth: 0,
      actionColumnWidth: 0,
      isActionColumnSticky: false,
    };
  }

  const normalizedRowNumberWidth = Math.max(0, rowNumberColumnWidth);
  const resolvedFrozenCount = resolveEffectiveFrozenColumnCount({
    columns,
    requestedFrozenCount: frozenColumnCount,
    rowNumberColumnWidth: normalizedRowNumberWidth,
    viewportWidth,
  });
  const frozenLeftColumns = columns.slice(0, resolvedFrozenCount);
  const frozenLeftColumn = frozenLeftColumns[0] ?? null;
  const scrollableColumns = columns.slice(resolvedFrozenCount);

  const frozenLeftOffsets: number[] = [];
  let stickyOffset = normalizedRowNumberWidth;
  let frozenLeftWidth = 0;
  for (const column of frozenLeftColumns) {
    frozenLeftOffsets.push(stickyOffset);
    stickyOffset += column.width;
    frozenLeftWidth += column.width;
  }

  let scrollableTotalWidth = 0;
  for (const column of scrollableColumns) {
    scrollableTotalWidth += column.width;
  }

  const normalizedAddWidth = Math.max(0, addColumnWidth);
  const normalizedTaskWidth = Math.max(0, taskColumnWidth);

  return {
    frozenLeftColumn,
    frozenLeftColumns,
    frozenLeftOffsets,
    scrollableColumns,
    rowNumberColumnWidth: normalizedRowNumberWidth,
    frozenLeftWidth,
    pinnedLeftWidth: normalizedRowNumberWidth + frozenLeftWidth,
    scrollableTotalWidth,
    addColumnWidth: normalizedAddWidth,
    taskColumnWidth: normalizedTaskWidth,
    actionColumnWidth: normalizedAddWidth + normalizedTaskWidth,
    isActionColumnSticky,
  };
}

export function computeHorizontalScrollMetrics(
  input: HorizontalScrollMetricsInput
): HorizontalScrollMetrics {
  const viewportWidth = Math.max(0, input.viewportWidth);
  const isActionColumnSticky = input.isActionColumnSticky ?? false;
  const totalContentWidth =
    input.frozenLeftWidth + input.scrollableTotalWidth + input.actionColumnWidth;
  const maxScrollLeft = Math.max(0, totalContentWidth - viewportWidth);
  const scrollLeft = clamp(input.scrollLeft, 0, maxScrollLeft);
  const canClip = input.scrollableTotalWidth > 0 && maxScrollLeft > HORIZONTAL_CLIP_EPSILON_PX;

  return {
    totalContentWidth,
    maxScrollLeft,
    scrollLeft,
    hasLeftClip: canClip && scrollLeft > HORIZONTAL_CLIP_EPSILON_PX,
    hasRightClip:
      isActionColumnSticky && canClip && scrollLeft < maxScrollLeft - HORIZONTAL_CLIP_EPSILON_PX,
  };
}

function pushFrozenColumnIds(
  target: string[],
  frozenLeft: BaseGridColumn | readonly BaseGridColumn[] | null
): void {
  if (!frozenLeft) return;
  if (Array.isArray(frozenLeft)) {
    for (const column of frozenLeft) {
      target.push(column.id);
    }
    return;
  }
  target.push((frozenLeft as BaseGridColumn).id);
}

/**
 * 汇总当前需要向数据源请求的列集合（全部左侧冻结列 + 按列块对齐的滚动列范围）。
 * 按 8 列分块对齐后，宽表横滚不会每移 1 列就发一次碎请求，同时仍远小于整行百列传输。
 */
export function collectProjectedColumnIds(
  frozenLeft: BaseGridColumn | readonly BaseGridColumn[] | null,
  scrollableColumns: readonly BaseGridColumn[],
  virtualScrollableIndices: readonly number[],
  chunkSize: number = DEFAULT_COLUMN_FETCH_CHUNK_SIZE
): readonly string[] {
  const result: string[] = [];
  pushFrozenColumnIds(result, frozenLeft);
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
 * 计算当前真正在可视区可见的数据列 ID（不含屏外缓冲列），供数据就绪判断使用。
 */
export function collectVisibleColumnIds(
  frozenLeft: BaseGridColumn | readonly BaseGridColumn[] | null,
  scrollableColumns: readonly BaseGridColumn[],
  frozenLeftWidth: number,
  stickyRightWidth: number,
  viewportWidth: number,
  scrollLeft: number
): readonly string[] {
  const result: string[] = [];
  pushFrozenColumnIds(result, frozenLeft);
  if (scrollableColumns.length === 0 || viewportWidth <= 0) {
    return result;
  }

  const visibleStart = scrollLeft;
  const visibleEnd = Math.max(
    visibleStart,
    scrollLeft + Math.max(0, viewportWidth - frozenLeftWidth - stickyRightWidth)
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
 * 计算把指定数据列滚入可视区所需的 scrollLeft。
 * 左侧冻结列（0 .. frozenColumnCount - 1）始终可见，无需横向滚动。
 */
export function computeScrollLeftToRevealColumn(input: RevealColumnScrollInput): number {
  const {
    columnIndex,
    columns,
    frozenLeftWidth,
    frozenColumnCount,
    actionColumnWidth,
    viewportWidth,
    currentScrollLeft,
    maxScrollLeft,
  } = input;

  const frozenCount = clamp(
    typeof frozenColumnCount === 'number' && Number.isFinite(frozenColumnCount)
      ? Math.floor(frozenColumnCount)
      : 1,
    0,
    columns.length
  );

  if (columnIndex < frozenCount || columnIndex >= columns.length || maxScrollLeft <= 0) {
    return clamp(currentScrollLeft, 0, maxScrollLeft);
  }

  let offsetInScrollable = 0;
  for (let i = frozenCount; i < columnIndex; i += 1) {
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
    return clamp(
      colRight - Math.max(frozenLeftWidth, viewportWidth - actionColumnWidth),
      0,
      maxScrollLeft
    );
  }
  return clamp(currentScrollLeft, 0, maxScrollLeft);
}
