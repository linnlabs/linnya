import { clamp } from '@linnya/foundation';
import type { BaseGridOperations, BaseSort } from '@plugin/base/shared';
import type { GridGroupSection } from './gridGrouping';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

export const BASE_GRID_MIN_COLUMN_WIDTH = 64;
export const BASE_GRID_MAX_COLUMN_WIDTH = 640;
export const BASE_GRID_AUTOFIT_MAX_COLUMN_WIDTH = 480;
export const DEFAULT_MAX_ROW_STRUCTURE_BATCH = 500;

export type GridDropPlacement = 'before' | 'after';

/** 一条记录可做的结构动作：网格行菜单与记录详情的“更多”菜单按同一口径决定显示哪几项。 */
export interface GridRowActionAvailability {
  readonly canDuplicate: boolean;
  readonly canInsertBelow: boolean;
  readonly canDelete: boolean;
}

export function resolveRowActionAvailability(
  operations: BaseGridOperations | undefined
): GridRowActionAvailability {
  return {
    canDuplicate: Boolean(operations?.duplicateRow),
    canInsertBelow: Boolean(operations?.addRow),
    canDelete: Boolean(operations?.deleteRow || operations?.deleteRows),
  };
}

export type ColumnReorderPlan =
  | {
      readonly ok: true;
      readonly changed: boolean;
      readonly orderedColumnIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type ColumnHidePlan =
  | {
      readonly ok: true;
      readonly remainingColumnIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface ManualRowReorderCheck {
  readonly allowed: boolean;
  readonly reason: string | null;
}

export type RowDragReorderPlan =
  | {
      readonly ok: true;
      readonly changed: boolean;
      readonly movingRowIndices: readonly number[];
      readonly beforeRowIndex: number | null;
      readonly afterRowIndex: number | null;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) return BASE_GRID_MIN_COLUMN_WIDTH;
  return clamp(Math.round(width), BASE_GRID_MIN_COLUMN_WIDTH, BASE_GRID_MAX_COLUMN_WIDTH);
}

/**
 * 依据已加载行的展示文本估算列宽自适应值：
 * 仅遍历当前缓存样本，避免触发整表读取；中文等宽字符按双倍宽度近似，最终钳制到 [64, 480]。
 */
export function estimateAutoFitColumnWidth(
  headerLabel: string,
  loadedDisplayValues: readonly string[]
): number {
  const measureLinePx = (line: string): number => {
    let units = 0;
    for (const ch of line) {
      units += ch.charCodeAt(0) > 0x7f ? 13 : 7.5;
    }
    return units;
  };

  // 表头留出操作按钮与左右内边距的余量。
  let maxPx = measureLinePx(headerLabel) + 40;
  for (const text of loadedDisplayValues) {
    if (!text) continue;
    for (const line of text.split('\n')) {
      const linePx = measureLinePx(line) + 24;
      if (linePx > maxPx) maxPx = linePx;
    }
  }
  return clamp(
    Math.ceil(maxPx),
    BASE_GRID_MIN_COLUMN_WIDTH,
    BASE_GRID_AUTOFIT_MAX_COLUMN_WIDTH
  );
}

/**
 * 计算拖动列头后的新列顺序：标题列（索引 0）始终固定在最前，不允许拖走也不允许把别列插到它前面。
 */
export function planColumnReorder(input: {
  readonly columnIds: readonly string[];
  readonly draggedColumnId: string;
  readonly targetColumnId: string;
  readonly placement: GridDropPlacement;
  readonly translate?: GridTranslateFn;
}): ColumnReorderPlan {
  const { columnIds, draggedColumnId, targetColumnId, placement } = input;
  const translate = input.translate ?? defaultGridMessageTranslate;
  const fromIndex = columnIds.indexOf(draggedColumnId);
  const targetIndex = columnIds.indexOf(targetColumnId);

  if (fromIndex < 0 || targetIndex < 0) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.column.reorderNotFound') };
  }
  if (fromIndex === 0) {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.column.titlePinnedReorder'),
    };
  }
  if (targetIndex === 0 && placement === 'before') {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.column.titlePinnedBefore'),
    };
  }
  if (draggedColumnId === targetColumnId) {
    return { ok: true, changed: false, orderedColumnIds: columnIds.slice() };
  }

  const remaining = columnIds.filter(id => id !== draggedColumnId);
  const remainingTargetIndex = remaining.indexOf(targetColumnId);
  const rawInsertIndex = placement === 'before' ? remainingTargetIndex : remainingTargetIndex + 1;
  // 再次兜底确保任何列都落在首列（索引 0）之后。
  const insertIndex = Math.max(1, rawInsertIndex);
  const ordered = remaining.slice();
  ordered.splice(insertIndex, 0, draggedColumnId);

  const changed = ordered.some((id, index) => id !== columnIds[index]);
  return { ok: true, changed, orderedColumnIds: ordered };
}

/**
 * 校验并规划隐藏列：标题列（索引 0）始终保留，且至少保留一列可见。
 */
export function planColumnHide(
  columnIds: readonly string[],
  columnId: string,
  translate: GridTranslateFn = defaultGridMessageTranslate
): ColumnHidePlan {
  const index = columnIds.indexOf(columnId);
  if (index < 0) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.column.hideNotFound') };
  }
  if (index === 0) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.column.titleCannotHide') };
  }
  if (columnIds.length <= 1) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.column.keepAtLeastOne') };
  }
  return {
    ok: true,
    remainingColumnIds: columnIds.filter(id => id !== columnId),
  };
}

/**
 * 视图设有任意显式排序时，行的先后由排序规则决定，禁止手动拖动行顺序并给出明确原因。
 */
export function checkManualRowReorderAllowed(
  sorts: readonly BaseSort[],
  translate: GridTranslateFn = defaultGridMessageTranslate
): ManualRowReorderCheck {
  if (sorts.length > 0) {
    return {
      allowed: false,
      reason: formatGridMessage(translate, 'base.grid.row.reorderBlockedSorted'),
    };
  }
  return { allowed: true, reason: null };
}

/**
 * 计算手动拖动行的移动集合及落点前后相邻行索引：
 * - 被拖行落在当前选区内时，整段选中行一起移动；否则仅移动被拖的那一行；
 * - 目标落点与原区间完全重合时归类为无变化，避免发出多余写请求。
 */
export function planRowDragReorder(input: {
  readonly draggedRowIndex: number;
  readonly targetRowIndex: number;
  readonly placement: GridDropPlacement;
  readonly selectionRowRange: { readonly startRow: number; readonly endRow: number } | null;
  readonly totalRows: number;
  readonly maxBatchRows?: number;
  readonly translate?: GridTranslateFn;
}): RowDragReorderPlan {
  const maxBatchRows = input.maxBatchRows ?? DEFAULT_MAX_ROW_STRUCTURE_BATCH;
  const translate = input.translate ?? defaultGridMessageTranslate;
  if (input.totalRows <= 1) {
    return { ok: true, changed: false, movingRowIndices: [], beforeRowIndex: null, afterRowIndex: null };
  }
  if (
    input.draggedRowIndex < 0 ||
    input.draggedRowIndex >= input.totalRows ||
    input.targetRowIndex < 0 ||
    input.targetRowIndex >= input.totalRows
  ) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.row.dragOutOfBounds') };
  }

  const dragInSelection =
    input.selectionRowRange !== null &&
    input.draggedRowIndex >= input.selectionRowRange.startRow &&
    input.draggedRowIndex <= input.selectionRowRange.endRow;

  const moveStart = dragInSelection ? input.selectionRowRange.startRow : input.draggedRowIndex;
  const moveEnd = dragInSelection ? input.selectionRowRange.endRow : input.draggedRowIndex;
  const moveCount = moveEnd - moveStart + 1;

  if (moveCount > maxBatchRows) {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.row.dragTooMany', {
        maxRows: maxBatchRows,
        count: moveCount,
      }),
    };
  }

  // 落点位于被移动区间内部或其紧邻边缘，顺序没有发生变化。
  if (
    (input.targetRowIndex >= moveStart && input.targetRowIndex <= moveEnd) ||
    (input.placement === 'after' && input.targetRowIndex === moveStart - 1) ||
    (input.placement === 'before' && input.targetRowIndex === moveEnd + 1)
  ) {
    return {
      ok: true,
      changed: false,
      movingRowIndices: [],
      beforeRowIndex: null,
      afterRowIndex: null,
    };
  }

  const movingRowIndices = Array.from({ length: moveCount }, (_, i) => moveStart + i);
  const rawSlot = input.placement === 'before' ? input.targetRowIndex : input.targetRowIndex + 1;

  // 在原索引空间里找落点左侧最近未移动行（afterRowIndex）与右侧最近未移动行（beforeRowIndex）。
  let afterRowIndex: number | null = null;
  for (let i = rawSlot - 1; i >= 0; i -= 1) {
    if (i < moveStart || i > moveEnd) {
      afterRowIndex = i;
      break;
    }
  }

  let beforeRowIndex: number | null = null;
  for (let i = rawSlot; i < input.totalRows; i += 1) {
    if (i < moveStart || i > moveEnd) {
      beforeRowIndex = i;
      break;
    }
  }

  return {
    ok: true,
    changed: true,
    movingRowIndices,
    beforeRowIndex,
    afterRowIndex,
  };
}

export interface GridRowMove {
  readonly first: number;
  readonly last: number;
  readonly after: number | null;
  readonly section?: { readonly keyId: string; readonly firstDataFlatIndex: number };
}

function rowMoveDestination({ first, last, after }: GridRowMove): number {
  const slot = (after ?? -1) + 1;
  return slot <= first ? slot : slot - (last - first + 1);
}

/** 与读取乐观窗口的反向映射互逆，供已选中的原位置跟随同一行移动。 */
export function nextRowIndexForMove(index: number, plan: GridRowMove): number {
  const start = rowMoveDestination(plan);
  return previousRowIndexForMove(index, {
    first: start,
    last: start + plan.last - plan.first,
    after: start < plan.first ? plan.last : plan.first - 1,
  });
}

/** 把乐观顺序的位置映回已发布的窗口，无需为整表复制行或重建位置表。 */
export function previousRowIndexForMove(index: number, plan: GridRowMove): number {
  const { first, last } = plan;
  const length = last - first + 1;
  const start = rowMoveDestination(plan);
  if (index >= start && index < start + length) return first + index - start;
  if (start < first && index >= start + length && index <= last) return index - length;
  if (start > first && index >= first && index < start) return index + length;
  return index;
}

export function isGroupRowMoveAllowed(
  first: number,
  last: number,
  source: GridGroupSection,
  target: GridGroupSection | undefined
): boolean {
  return source.keyId === target?.keyId && first >= source.firstDataFlatIndex && last <= source.endFlatIndex;
}
