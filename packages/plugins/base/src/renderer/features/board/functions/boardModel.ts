import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import {
  computeCardFieldsBlockHeight,
  serializeGroupKey,
  type BaseGridColumn,
  type GridGroupBucket,
  type GridTranslateFn,
} from '../../grid';
import { defaultBoardTranslate, formatBoardMessage } from '../definitions/boardMessages';
import type { BaseBoardLane, BaseBoardSelectableColumn } from '../definitions/boardTypes';

const DEFAULT_MAX_CARD_FIELDS = 3;
export const BOARD_CARD_GAP_PX = 8;
// 看板卡片固定头部基础高度：上下内边距（10+8）+ 标题操作行（24）+ 底部余量（6）。
const BOARD_CARD_BASE_HEIGHT_PX = 48;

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
 * 构建看板分列列表：空值列始终置顶放最前，随后按选项定义顺序输出全部选项列（含 0 卡片空列，便于拖入），
 * 再追加数据源返回但未在当前选项表中的遗留分桶。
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
  lanes.push({
    key: null,
    keyId: emptyKeyId,
    name: formatBoardMessage(translate, 'base.board.emptyLane'),
    isEmpty: true,
    count: countByKeyId.get(emptyKeyId) ?? 0,
    color: null,
    statusCategory: null,
  });
  emitted.add(emptyKeyId);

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
      statusCategory: groupColumn.type === 'status' ? (option.category ?? 'todo') : null,
    });
  }

  for (const [keyId, count] of countByKeyId.entries()) {
    if (emitted.has(keyId)) continue;
    const key = keyByKeyId.get(keyId) ?? null;
    lanes.push({
      key,
      keyId,
      name: key === null ? formatBoardMessage(translate, 'base.board.emptyLane') : String(key),
      isEmpty: key === null,
      count,
      color: null,
      statusCategory: groupColumn.type === 'status' ? 'todo' : null,
    });
  }

  return lanes;
}

/**
 * 解析卡片主体展示列（排除首列标题列与当前分列依据列）。
 */
export function resolveBoardCardColumns(
  columns: readonly BaseGridColumn[],
  groupColumnId: string | null,
  requestedCardColumnIds?: readonly string[]
): readonly BaseGridColumn[] {
  const titleId = columns[0]?.id ?? null;
  const eligible = columns.filter(col => col.id !== titleId && col.id !== groupColumnId);
  if (requestedCardColumnIds !== undefined) {
    const byId = new Map(eligible.map(col => [col.id, col]));
    const picked: BaseGridColumn[] = [];
    const seen = new Set<string>();
    for (const id of requestedCardColumnIds) {
      if (seen.has(id)) continue;
      const col = byId.get(id);
      if (!col) continue;
      seen.add(id);
      picked.push(col);
    }
    return picked;
  }
  return eligible.slice(0, DEFAULT_MAX_CARD_FIELDS);
}

/**
 * 统一槽位高度模型：按视图配置的卡片字段数（受上限与省略行约束）精确计算卡片与槽位步进高度，
 * 既支持列内万级卡片 O(1) 算术虚拟滚动，也确保多字段配置下底部不被截断。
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
