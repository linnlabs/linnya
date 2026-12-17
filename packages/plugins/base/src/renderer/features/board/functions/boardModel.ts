import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import {
  computeActualCardFieldsBlockHeight,
  computeCardFieldsBlockHeight,
  serializeGroupKey,
  type BaseGridColumn,
  type GridGroupBucket,
  type GridTranslateFn,
  statusIconKind,
} from '../../grid';
import { defaultBoardTranslate, formatBoardMessage } from '../definitions/boardMessages';
import type {
  BaseBoardLane,
  BaseBoardPendingMove,
  BaseBoardSelectableColumn,
} from '../definitions/boardTypes';

export const BOARD_CARD_GAP_PX = 8;
// 看板卡片固定头部基础高度：上下边框（1+1）+ 上下内边距（12+12）+ 标题操作行（24）。
const BOARD_CARD_BASE_HEIGHT_PX = 50;

/** 仅允许单选（select）或状态（status）列作为看板分列依据。 */
export function isBoardGroupableColumn(column: BaseGridColumn): column is BaseBoardSelectableColumn {
  return column.type === 'select' || column.type === 'status';
}

export function listBoardGroupableColumns(
  columns: readonly BaseGridColumn[]
): readonly BaseBoardSelectableColumn[] {
  return columns.filter(isBoardGroupableColumn);
}

export function resolveBoardGroupColumn(
  columns: readonly BaseGridColumn[],
  requestedColumnId: string | null | undefined
): BaseBoardSelectableColumn | null {
  const candidates = listBoardGroupableColumns(columns);
  if (candidates.length === 0) return null;
  if (requestedColumnId) {
    const exact = candidates.find(col => col.id === requestedColumnId);
    if (exact) return exact;
  }
  return candidates.find(col => col.type === 'status') ?? candidates[0];
}

/**
 * 构建看板分列列表：按选项定义顺序输出全部选项列（含 0 卡片空列，便于拖入），
 * 追加数据源返回但未在当前选项表中的遗留分桶，最后放置空值列（“未设置”）。
 */
export function buildBoardLanes(
  groupColumn: BaseBoardSelectableColumn,
  buckets: readonly GridGroupBucket[],
  translate: GridTranslateFn = defaultBoardTranslate
): readonly BaseBoardLane[] {
  const countByKeyId = new Map<string, number>();
  const keyByKeyId = new Map<string, SemanticRecordGroupKey>();
  for (const bucket of buckets) {
    const keyId = serializeGroupKey(bucket.key);
    countByKeyId.set(keyId, (countByKeyId.get(keyId) ?? 0) + bucket.count);
    keyByKeyId.set(keyId, bucket.key);
  }

  const lanes: BaseBoardLane[] = [];
  const emitted = new Set<string>();
  const emptyKeyId = serializeGroupKey(null);

  for (const option of groupColumn.options ?? []) {
    if (typeof option.id !== 'string' || option.id.length === 0) continue;
    const keyId = serializeGroupKey(option.id);
    if (emitted.has(keyId)) continue;
    emitted.add(keyId);
    lanes.push({
      key: option.id,
      keyId,
      name: option.name,
      isEmpty: false,
      count: countByKeyId.get(keyId) ?? 0,
      color: option.color ?? null,
      statusCategory: groupColumn.type === 'status' ? statusIconKind(option.category) : null,
    });
  }

  for (const [keyId, count] of countByKeyId.entries()) {
    if (emitted.has(keyId) || keyId === emptyKeyId) continue;
    const key = keyByKeyId.get(keyId) ?? null;
    if (key === null) continue;
    emitted.add(keyId);
    lanes.push({
      key,
      keyId,
      name: String(key),
      isEmpty: false,
      count,
      color: null,
      statusCategory: groupColumn.type === 'status' ? statusIconKind(null) : null,
    });
  }

  lanes.push({
    key: null,
    keyId: emptyKeyId,
    name: formatBoardMessage(translate, 'base.board.emptyLane'),
    isEmpty: true,
    count: countByKeyId.get(emptyKeyId) ?? 0,
    color: null,
    statusCategory: null,
  });

  return lanes;
}

/**
 * 解析卡片主体展示列（排除首列标题列与当前分列依据列）。
 */
export { resolveCardFields as resolveBoardCardColumns } from '../../../shared/functions/cardFields';

/**
 * 按单张卡片实际可见的非空字段数与省略行精确计算卡片高度；
 * 空字段不渲染、也不占用固定高度（0 字段卡片仅占标题基础高度）。
 */
export function computeBoardCardHeightForFields(
  visibleFieldCount: number,
  hasOverflowRow = false
): number {
  return (
    BOARD_CARD_BASE_HEIGHT_PX +
    computeActualCardFieldsBlockHeight(visibleFieldCount, hasOverflowRow)
  );
}

/**
 * 统一槽位高度估算模型：按视图配置的卡片字段数（受上限与省略行约束）计算估算卡片与槽位步进高度，
 * 供未加载占位行估算使用。
 */
export function computeBoardCardSlotPitch(cardFieldCount: number): {
  readonly cardHeight: number;
  readonly slotPitch: number;
} {
  const { blockHeight } = computeCardFieldsBlockHeight(cardFieldCount);
  const cardHeight = BOARD_CARD_BASE_HEIGHT_PX + blockHeight;
  return { cardHeight, slotPitch: cardHeight + BOARD_CARD_GAP_PX };
}

/**
 * 固定卡片高度模型下的算术虚拟窗口计算：不建位置表，支持万级卡片列内 O(1) 窗口计算。
 */
export interface BoardVirtualCardWindow {
  readonly totalHeight: number;
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
  readonly slots: readonly { readonly index: number; readonly top: number }[];
}

export interface BoardDynamicCardSlot {
  readonly index: number;
  readonly top: number;
  readonly cardHeight: number;
}

export interface BoardDynamicVirtualCardWindow {
  readonly totalHeight: number;
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
  readonly slots: readonly BoardDynamicCardSlot[];
  readonly getSlotBounds: (index: number) => {
    readonly top: number;
    readonly cardHeight: number;
    readonly slotPitch: number;
  };
}

interface BoardHeightOverride {
  readonly index: number;
  readonly deltaThrough: number;
}

/**
 * 变高卡片虚拟窗口计算：已加载卡片按实际非空字段数独立定高（空字段不占位），
 * 未加载卡片沿用 defaultCardHeight；仅对已测高度建稀疏增量前缀表，支持万级卡片列 O(log N · log K) 定位。
 */
export function computeBoardLaneDynamicWindow(params: {
  readonly totalCount: number;
  readonly defaultCardHeight: number;
  readonly measuredHeights: ReadonlyMap<number, number>;
  readonly viewportHeight: number;
  readonly scrollTop: number;
  readonly overscan?: number;
}): BoardDynamicVirtualCardWindow {
  const {
    totalCount,
    defaultCardHeight,
    measuredHeights,
    viewportHeight,
    scrollTop,
    overscan = 4,
  } = params;
  const baseCardHeight = Math.max(BOARD_CARD_BASE_HEIGHT_PX, Math.round(defaultCardHeight));
  const defaultPitch = baseCardHeight + BOARD_CARD_GAP_PX;

  const emptyBounds = () => ({ top: 0, cardHeight: baseCardHeight, slotPitch: defaultPitch });
  if (totalCount <= 0) {
    return {
      totalHeight: 0,
      visibleFirst: 0,
      visibleLast: -1,
      renderFirst: 0,
      renderLast: -1,
      slots: [],
      getSlotBounds: emptyBounds,
    };
  }

  const sortedIndices: number[] = [];
  for (const idx of measuredHeights.keys()) {
    if (idx >= 0 && idx < totalCount) sortedIndices.push(idx);
  }
  sortedIndices.sort((a, b) => a - b);

  const overrides: BoardHeightOverride[] = [];
  let runningDelta = 0;
  for (const index of sortedIndices) {
    const measured = measuredHeights.get(index);
    if (measured === undefined) continue;
    const clampedHeight = Math.max(BOARD_CARD_BASE_HEIGHT_PX, Math.round(measured));
    const delta = clampedHeight - baseCardHeight;
    if (delta === 0) continue;
    runningDelta += delta;
    overrides.push({ index, deltaThrough: runningDelta });
  }

  function deltaBefore(index: number): number {
    if (overrides.length === 0 || index <= overrides[0].index) return 0;
    let lo = 0;
    let hi = overrides.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (overrides[mid].index < index) lo = mid;
      else hi = mid - 1;
    }
    return overrides[lo].index < index ? overrides[lo].deltaThrough : 0;
  }

  function cardHeightOf(index: number): number {
    const measured = measuredHeights.get(index);
    return measured === undefined
      ? baseCardHeight
      : Math.max(BOARD_CARD_BASE_HEIGHT_PX, Math.round(measured));
  }

  function topOf(index: number): number {
    return index * defaultPitch + deltaBefore(index);
  }

  const totalHeight = Math.max(0, totalCount * defaultPitch + runningDelta);
  const safeTop = Math.max(0, Math.min(totalHeight, scrollTop));
  const safeViewport = Math.max(BOARD_CARD_BASE_HEIGHT_PX + BOARD_CARD_GAP_PX, viewportHeight);

  function findIndexAtOffset(offset: number): number {
    if (offset <= 0) return 0;
    if (offset >= totalHeight) return totalCount - 1;
    let lo = 0;
    let hi = totalCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const midEnd = topOf(mid) + cardHeightOf(mid) + BOARD_CARD_GAP_PX;
      if (midEnd <= offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const visibleFirst = findIndexAtOffset(safeTop);
  const visibleLast = Math.max(
    visibleFirst,
    findIndexAtOffset(Math.max(safeTop, safeTop + safeViewport - 1))
  );
  const renderFirst = Math.max(0, visibleFirst - overscan);
  const renderLast = Math.min(totalCount - 1, visibleLast + overscan);

  const slots: BoardDynamicCardSlot[] = [];
  let cursorTop = topOf(renderFirst);
  for (let index = renderFirst; index <= renderLast; index += 1) {
    const cardHeight = cardHeightOf(index);
    slots.push({ index, top: cursorTop, cardHeight });
    cursorTop += cardHeight + BOARD_CARD_GAP_PX;
  }

  return {
    totalHeight,
    visibleFirst,
    visibleLast,
    renderFirst,
    renderLast,
    slots,
    getSlotBounds(index: number) {
      const clamped = Math.max(0, Math.min(totalCount - 1, index));
      const cardHeight = cardHeightOf(clamped);
      return {
        top: topOf(clamped),
        cardHeight,
        slotPitch: cardHeight + BOARD_CARD_GAP_PX,
      };
    },
  };
}

export function computeBoardLaneVirtualWindow(params: {
  readonly totalCount: number;
  readonly slotPitch: number;
  readonly viewportHeight: number;
  readonly scrollTop: number;
  readonly overscan?: number;
}): BoardVirtualCardWindow {
  const { totalCount, slotPitch, viewportHeight, scrollTop, overscan = 4 } = params;
  if (totalCount <= 0 || slotPitch <= 0) {
    return { totalHeight: 0, visibleFirst: 0, visibleLast: -1, renderFirst: 0, renderLast: -1, slots: [] };
  }
  const totalHeight = totalCount * slotPitch;
  const safeTop = Math.max(0, Math.min(totalHeight, scrollTop));
  const safeViewport = Math.max(slotPitch, viewportHeight);
  const visibleFirst = Math.max(0, Math.min(totalCount - 1, Math.floor(safeTop / slotPitch)));
  const visibleLast = Math.max(
    visibleFirst,
    Math.min(totalCount - 1, Math.ceil((safeTop + safeViewport) / slotPitch) - 1)
  );
  const renderFirst = Math.max(0, visibleFirst - overscan);
  const renderLast = Math.min(totalCount - 1, visibleLast + overscan);
  const slots: { readonly index: number; readonly top: number }[] = [];
  for (let index = renderFirst; index <= renderLast; index += 1) {
    slots.push({ index, top: index * slotPitch });
  }
  return { totalHeight, visibleFirst, visibleLast, renderFirst, renderLast, slots };
}

/**
 * 在手动排序列内拖动卡片时，算出传给 `moveRows` 的 `afterRowId`（置顶为 `null`）。
 */
export function computeBoardIntraLaneAfterRowId(params: {
  readonly draggedRowId: string;
  readonly targetIndex: number;
  readonly placement: 'before' | 'after';
  readonly getRowIdAt: (index: number) => string | undefined;
}): string | null | undefined {
  const { draggedRowId, targetIndex, placement, getRowIdAt } = params;
  const anchorIndex = placement === 'after' ? targetIndex : targetIndex - 1;
  if (anchorIndex < 0) return null;
  const candidate = getRowIdAt(anchorIndex);
  if (!candidate) return undefined;
  if (candidate === draggedRowId) {
    if (anchorIndex - 1 < 0) return null;
    return getRowIdAt(anchorIndex - 1);
  }
  return candidate;
}

/** 摘掉原卡之后，这张卡在目标列里插入的位置；没有指定落点（空列、菜单移列）时放到列顶。 */
export function computeBoardInsertIndex(params: {
  readonly sameLane: boolean;
  readonly sourceIndex: number;
  readonly targetIndex?: number;
  readonly placement?: 'before' | 'after';
}): number {
  if (params.targetIndex === undefined) return 0;
  const index = params.placement === 'after' ? params.targetIndex + 1 : params.targetIndex;
  return params.sameLane && index > params.sourceIndex ? index - 1 : index;
}

/** 写入确认前各列张数按移动后的结果显示。 */
export function projectBoardLaneCounts(
  lanes: readonly BaseBoardLane[],
  move: BaseBoardPendingMove | null
): readonly BaseBoardLane[] {
  if (!move || move.sourceLaneKeyId === move.targetLaneKeyId) return lanes;
  return lanes.map(lane => {
    if (lane.keyId === move.sourceLaneKeyId) return { ...lane, count: Math.max(0, lane.count - 1) };
    if (lane.keyId === move.targetLaneKeyId) return { ...lane, count: lane.count + 1 };
    return lane;
  });
}

/** 移动后的显示位置对应缓存里的哪一张；正在移动的那张返回 `'moved'`。 */
export function resolveBoardCardSourceIndex(
  move: BaseBoardPendingMove | null,
  laneKeyId: string,
  cardIndex: number
): number | 'moved' {
  if (!move) return cardIndex;
  let index = cardIndex;
  if (laneKeyId === move.targetLaneKeyId) {
    if (index === move.insertIndex) return 'moved';
    if (index > move.insertIndex) index -= 1;
  }
  if (laneKeyId === move.sourceLaneKeyId && index >= move.sourceIndex) index += 1;
  return index;
}
