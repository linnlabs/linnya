import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import type { BaseWindowRow } from '@plugin/base/shared';
import { shallowRef, type ComputedRef, type ShallowRef } from 'vue';

export interface GridHoverStateOptions {
  readonly hasRowReorderPort: ComputedRef<boolean>;
  readonly getDraggedRowIndex: () => number | null;
  readonly isRowActive: (rowIndex: number) => boolean;
  readonly isRowEditing: (rowId: string | undefined) => boolean;
  readonly isInlineEditingCell: (rowId: string | undefined, columnId: string) => boolean;
}

export interface GridHoverStateController {
  readonly hoveredRowIndex: ShallowRef<number | null>;
  readonly hoveredCell: ShallowRef<{ rowIndex: number; columnId: string } | null>;
  onBodyMouseMove(event: MouseEvent): void;
  onBodyMouseLeave(): void;
  getHoveredCellSource(
    rowIndex: number,
    record: BaseWindowRow | undefined,
    columnId: string
  ): SemanticRecordCellSource | null;
  shouldShowRowDragHandle(rowIndex: number, rowId: string | undefined): boolean;
  shouldShowRowExpandButton(rowIndex: number, rowId: string | undefined): boolean;
}

/**
 * 追踪表体悬停行与悬停单元格：驱动行首拖拽柄、行详情展开钮与每格来源徽标的按需显隐，
 * 避免未悬停单元格常驻占位 DOM。
 */
export function useGridHoverState(options: GridHoverStateOptions): GridHoverStateController {
  const hoveredRowIndex = shallowRef<number | null>(null);
  const hoveredCell = shallowRef<{ rowIndex: number; columnId: string } | null>(null);

  function onBodyMouseMove(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const rowEl = target.closest<HTMLElement>('.base-grid__row[data-row-index]');
    if (!rowEl || rowEl.dataset.rowIndex === undefined) {
      hoveredRowIndex.value = null;
      hoveredCell.value = null;
      return;
    }
    const next = Number(rowEl.dataset.rowIndex);
    if (Number.isSafeInteger(next) && hoveredRowIndex.value !== next) {
      hoveredRowIndex.value = next;
    }
    const cellEl = target.closest<HTMLElement>('.base-grid__cell[data-column-id]');
    const columnId = cellEl?.dataset.columnId;
    if (Number.isSafeInteger(next) && columnId) {
      if (hoveredCell.value?.rowIndex !== next || hoveredCell.value.columnId !== columnId) {
        hoveredCell.value = { rowIndex: next, columnId };
      }
    } else if (hoveredCell.value !== null) {
      hoveredCell.value = null;
    }
  }

  function onBodyMouseLeave(): void {
    hoveredRowIndex.value = null;
    hoveredCell.value = null;
  }

  function getHoveredCellSource(
    rowIndex: number,
    record: BaseWindowRow | undefined,
    columnId: string
  ): SemanticRecordCellSource | null {
    const hovered = hoveredCell.value;
    if (!hovered || hovered.rowIndex !== rowIndex || hovered.columnId !== columnId) return null;
    if (!record || options.isInlineEditingCell(record.rowId, columnId)) return null;
    return record.sources?.[columnId] ?? null;
  }

  function shouldShowRowDragHandle(rowIndex: number, rowId: string | undefined): boolean {
    if (!options.hasRowReorderPort.value || options.isRowEditing(rowId)) return false;
    return (
      hoveredRowIndex.value === rowIndex ||
      options.isRowActive(rowIndex) ||
      options.getDraggedRowIndex() === rowIndex
    );
  }

  function shouldShowRowExpandButton(rowIndex: number, rowId: string | undefined): boolean {
    if (!rowId || options.isRowEditing(rowId)) return false;
    return hoveredRowIndex.value === rowIndex || options.isRowActive(rowIndex);
  }

  return {
    hoveredRowIndex,
    hoveredCell,
    onBodyMouseMove,
    onBodyMouseLeave,
    getHoveredCellSource,
    shouldShowRowDragHandle,
    shouldShowRowExpandButton,
  };
}
