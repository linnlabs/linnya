import { shallowRef, type ComputedRef, type ShallowRef } from 'vue';

export interface GridHoverStateOptions {
  readonly hasRowReorderPort: ComputedRef<boolean>;
  readonly getDraggedRowIndex: () => number | null;
  readonly isRowActive: (rowIndex: number) => boolean;
  readonly isRowEditing: (rowId: string | undefined) => boolean;
}

export interface GridHoverStateController {
  readonly hoveredRowIndex: ShallowRef<number | null>;
  readonly hoveredCell: ShallowRef<{ rowIndex: number; columnId: string } | null>;
  onBodyMouseMove(event: MouseEvent): void;
  onBodyMouseLeave(): void;
  shouldShowRowDragHandle(rowIndex: number, rowId: string | undefined): boolean;
  shouldShowRowExpandButton(rowIndex: number, rowId: string | undefined): boolean;
}

/**
 * 追踪表体悬停行与悬停单元格：驱动行首拖拽柄、行详情展开钮与生成列单格悬停动作的按需显隐。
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

  function shouldShowRowDragHandle(rowIndex: number, rowId: string | undefined): boolean {
    if (!options.hasRowReorderPort.value || options.isRowEditing(rowId)) return false;
    return hoveredRowIndex.value === rowIndex || options.getDraggedRowIndex() === rowIndex;
  }

  function shouldShowRowExpandButton(rowIndex: number, rowId: string | undefined): boolean {
    if (!rowId || options.isRowEditing(rowId)) return false;
    return hoveredRowIndex.value === rowIndex;
  }

  return {
    hoveredRowIndex,
    hoveredCell,
    onBodyMouseMove,
    onBodyMouseLeave,
    shouldShowRowDragHandle,
    shouldShowRowExpandButton,
  };
}
