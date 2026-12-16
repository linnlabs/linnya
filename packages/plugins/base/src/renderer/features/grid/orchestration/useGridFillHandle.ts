import { onBeforeUnmount, shallowRef } from 'vue';
import {
  computeFillPreviewBounds,
  planFillCellChanges,
  type GridFillPreview,
  type GridRectBounds,
} from '../functions/gridPasteAndFill';
import type { GridPasteAndFillOptions } from '../definitions/gridPasteAndFillTypes';
import type { GridBatchWriter } from './useGridBatchWriter';

/** 填充柄拖拽、填充到某格与 ⌘D 向下填充：算出预览范围，提交时与粘贴共用同一套成批写入。 */
export function useGridFillHandle(options: GridPasteAndFillOptions, writer: GridBatchWriter) {
  const { limits, getTranslate, ensureVisibleRowsLoaded, executeBatchPlan } = writer;
  const fillPreview = shallowRef<GridFillPreview | null>(null);

  let activeFillSource: GridRectBounds | null = null;

  function isCellInFillPreview(rowIndex: number, columnIndex: number): boolean {
    const preview = fillPreview.value;
    if (!preview) return false;
    const { startRow, endRow, startCol, endCol } = preview.targetBounds;
    return (
      rowIndex >= startRow && rowIndex <= endRow && columnIndex >= startCol && columnIndex <= endCol
    );
  }

  async function commitFillPreview(preview: GridFillPreview): Promise<boolean> {
    const visibleColumns = options.resolvedColumns.value;
    const sourceColumnIds: string[] = [];
    for (let c = preview.sourceBounds.startCol; c <= preview.sourceBounds.endCol; c += 1) {
      const col = visibleColumns[c];
      if (col) sourceColumnIds.push(col.id);
    }

    const sourceRows = await ensureVisibleRowsLoaded(
      preview.sourceBounds.startRow,
      preview.sourceBounds.endRow,
      sourceColumnIds
    );
    const translate = getTranslate();

    return executeBatchPlan({
      targetBounds: preview.targetBounds,
      selectAfterSuccess: preview.fullBounds,
      buildPlan: getTargetRow =>
        planFillCellChanges({
          sourceBounds: preview.sourceBounds,
          targetBounds: preview.targetBounds,
          visibleRowCount: options.rowCount.value,
          visibleColumns,
          registry: options.editorRegistry.value,
          getSourceRow: index => sourceRows.get(index) ?? options.getCachedRow(index),
          getTargetRow,
          limits,
          translate,
        }),
    });
  }

  function resolvePointerCell(event: MouseEvent): { rowIndex: number; colIndex: number } | null {
    const hitEl =
      (event.target instanceof Element
        ? event.target.closest<HTMLElement>('.base-grid__cell[data-column-id]')
        : null) ??
      (typeof document !== 'undefined'
        ? (document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('.base-grid__cell[data-column-id]') ?? null)
        : null);
    if (!hitEl) return null;
    const rowIndex = Number(hitEl.dataset.rowIndex);
    const columnId = hitEl.dataset.columnId;
    if (!Number.isSafeInteger(rowIndex) || !columnId) return null;
    const colIndex = options.columnIndexById.value.get(columnId);
    if (colIndex === undefined) return null;
    return { rowIndex, colIndex };
  }

  function onFillMouseMove(event: MouseEvent): void {
    if (!activeFillSource) return;
    const cell = resolvePointerCell(event);
    if (!cell) return;
    fillPreview.value = computeFillPreviewBounds(activeFillSource, cell.rowIndex, cell.colIndex);
  }

  function cleanupFillListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onFillMouseMove);
      window.removeEventListener('mouseup', onFillMouseUp);
    }
  }

  function onFillMouseUp(): void {
    cleanupFillListeners();
    const preview = fillPreview.value;
    activeFillSource = null;
    fillPreview.value = null;
    if (preview) {
      void commitFillPreview(preview);
    }
  }

  function onFillHandleMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return;
    const bounds = options.selectionBounds.value;
    if (!bounds) return;
    activeFillSource = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    fillPreview.value = null;
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onFillMouseMove);
      window.addEventListener('mouseup', onFillMouseUp);
    }
  }

  async function fillToCell(targetRowIndex: number, targetColumnIndex: number): Promise<boolean> {
    const bounds = options.selectionBounds.value;
    if (!bounds) return false;
    const preview = computeFillPreviewBounds(
      {
        startRow: bounds.startRow,
        endRow: bounds.endRow,
        startCol: bounds.startCol,
        endCol: bounds.endCol,
      },
      targetRowIndex,
      targetColumnIndex
    );
    if (!preview) return false;
    return commitFillPreview(preview);
  }

  /**
   * ⌘D / Ctrl+D 向下填充：将当前矩形选区第一行的值批量填充到选区其余行，
   * 复用填充柄与粘贴的校验、原子 writeCells 与撤销栈。
   */
  async function fillDownSelection(): Promise<boolean> {
    const bounds = options.selectionBounds.value;
    if (!bounds || bounds.endRow <= bounds.startRow) return false;
    return commitFillPreview({
      direction: 'down',
      sourceBounds: {
        startRow: bounds.startRow,
        endRow: bounds.startRow,
        startCol: bounds.startCol,
        endCol: bounds.endCol,
      },
      targetBounds: {
        startRow: bounds.startRow + 1,
        endRow: bounds.endRow,
        startCol: bounds.startCol,
        endCol: bounds.endCol,
      },
      fullBounds: {
        startRow: bounds.startRow,
        endRow: bounds.endRow,
        startCol: bounds.startCol,
        endCol: bounds.endCol,
      },
    });
  }

  onBeforeUnmount(() => {
    cleanupFillListeners();
    activeFillSource = null;
    fillPreview.value = null;
  });

  return { fillPreview, isCellInFillPreview, onFillHandleMouseDown, fillToCell, fillDownSelection };
}
