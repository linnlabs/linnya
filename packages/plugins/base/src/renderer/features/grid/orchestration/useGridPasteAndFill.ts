import {
  expandPasteMatrixToTarget,
  parseClipboardGrid,
  planBatchCellChanges,
  planClearSelectionChanges,
  type GridRectBounds,
} from '../functions/gridPasteAndFill';
import type { GridPasteAndFillOptions } from '../definitions/gridPasteAndFillTypes';
import { useGridBatchWriter } from './useGridBatchWriter';
import { useGridFillHandle } from './useGridFillHandle';
import { useGridPasteAppend } from './useGridPasteAppend';

/**
 * 网格粘贴、填充与清空的入口：把剪贴板内容展开到目标范围，范围超出表底时转去先确认再追加行。
 * 成批写入与问题格在 useGridBatchWriter，追加行在 useGridPasteAppend，填充柄在 useGridFillHandle；
 * 它们共用同一个写入器，所以忙碌状态和问题标注只有一份。
 */
export function useGridPasteAndFill(options: GridPasteAndFillOptions) {
  const writer = useGridBatchWriter(options);
  const { limits, getTranslate, state, hasIssues, clearIssues, getCellIssue, executeBatchPlan } =
    writer;
  const append = useGridPasteAppend(options, writer);
  const { preparePasteBeyondBottom } = append;
  const fill = useGridFillHandle(options, writer);

  async function executeBatchWrite(input: {
    readonly targetBounds: GridRectBounds;
    readonly matrix: readonly (readonly string[])[];
    readonly selectAfterSuccess: GridRectBounds;
  }): Promise<boolean> {
    const translate = getTranslate();
    return executeBatchPlan({
      targetBounds: input.targetBounds,
      selectAfterSuccess: input.selectAfterSuccess,
      buildPlan: getRow =>
        planBatchCellChanges({
          targetBounds: input.targetBounds,
          matrix: input.matrix,
          visibleRowCount: options.rowCount.value,
          visibleColumns: options.resolvedColumns.value,
          registry: options.editorRegistry.value,
          getRow,
          limits,
          translate,
        }),
    });
  }

  async function clearBounds(bounds: GridRectBounds): Promise<boolean> {
    const translate = getTranslate();
    return executeBatchPlan({
      targetBounds: bounds,
      selectAfterSuccess: bounds,
      buildPlan: getRow =>
        planClearSelectionChanges({
          targetBounds: bounds,
          visibleRowCount: options.rowCount.value,
          visibleColumns: options.resolvedColumns.value,
          getRow,
          limits,
          translate,
        }),
    });
  }

  async function clearSelection(): Promise<boolean> {
    const bounds = options.selectionBounds.value;
    if (!bounds || options.rowCount.value <= 0) return false;
    return clearBounds({
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    });
  }

  async function pasteClipboardData(input: {
    readonly html?: string;
    readonly text?: string;
  }): Promise<boolean> {
    const parsed = parseClipboardGrid(input);
    const fallbackActiveCell =
      options.activeCell.value ??
      (options.rowCount.value === 0 && options.resolvedColumns.value.length > 0
        ? { rowIndex: 0, columnIndex: 0 }
        : null);
    const expanded = expandPasteMatrixToTarget({
      matrix: parsed,
      selectionBounds: options.selectionBounds.value,
      activeCell: fallbackActiveCell,
    });
    if (!expanded) return false;

    if (
      expanded.targetBounds.endRow >= options.rowCount.value &&
      Boolean(options.source.value.operations?.addRow)
    ) {
      return preparePasteBeyondBottom({
        targetBounds: expanded.targetBounds,
        matrix: expanded.expandedMatrix,
        selectAfterSuccess: expanded.targetBounds,
      });
    }

    return executeBatchWrite({
      targetBounds: expanded.targetBounds,
      matrix: expanded.expandedMatrix,
      selectAfterSuccess: expanded.targetBounds,
    });
  }

  function handleNativePasteEvent(event: ClipboardEvent): void {
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!html && !text) return;
    event.preventDefault();
    void pasteClipboardData({ html, text });
  }

  return {
    state,
    fillPreview: fill.fillPreview,
    pendingPasteAppend: append.pendingPasteAppend,
    hasIssues,
    clearIssues,
    getCellIssue,
    isCellInFillPreview: fill.isCellInFillPreview,
    executeBatchWrite,
    clearBounds,
    clearSelection,
    pasteClipboardData,
    confirmPasteAppend: append.confirmPasteAppend,
    cancelPasteAppend: append.cancelPasteAppend,
    handleNativePasteEvent,
    onFillHandleMouseDown: fill.onFillHandleMouseDown,
    fillToCell: fill.fillToCell,
    fillDownSelection: fill.fillDownSelection,
  };
}
