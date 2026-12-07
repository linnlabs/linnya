import type { JsonValue } from '@app/schemas';
import { computed, shallowRef, watch, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type {
  BaseGridColumn,
  BaseGridRowHeight,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import { useGridColumnLayout } from './useGridColumnLayout';
import { useGridColumnMenu } from './useGridColumnMenu';
import { useGridCopyController } from './useGridCopyController';
import { useGridEditController } from './useGridEditController';
import { useGridPasteAndFill } from './useGridPasteAndFill';
import { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import { useGridStructureOps, type ColumnWidthPreview } from './useGridStructureOps';
import { useGridViewportScroll } from './useGridViewportScroll';
import { useRowWindowController } from './useRowWindowController';

export interface GridRuntimeOptions {
  readonly table: Ref<BaseGridTableSource>;
  readonly columns: Ref<readonly BaseGridColumn[] | undefined>;
  readonly hiddenColumns?: Ref<readonly BaseGridColumn[] | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly rowHeight: Ref<BaseGridRowHeight>;
  readonly prefetchEnabled: Ref<boolean>;
  readonly clipboardWriter?: Ref<GridClipboardWriter | undefined>;
  readonly copyLimits?: GridCopyLimits;
  readonly pasteLimits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
}

/**
 * 网格运行时薄装配层：按职责组合列布局、窗口缓存、视口滚动、选区键盘与就地编辑。
 */
export function useGridRuntime(options: GridRuntimeOptions) {
  const viewportRef = shallowRef<HTMLDivElement | null>(null);
  const viewportWidth = shallowRef(0);
  const scrollLeft = shallowRef(0);
  const columnWidthPreviewRef = shallowRef<ColumnWidthPreview | null>(null);

  const sourceRef = computed(() => options.table.value.source);
  const containerIdRef = computed(() => options.table.value.containerId);
  const filterRef = computed(() => options.table.value.filter);
  const sortsRef = computed(() => options.table.value.sorts ?? []);

  const columnLayout = useGridColumnLayout({
    table: options.table,
    columns: options.columns,
    editorRegistry: options.editorRegistry,
    viewportRef,
    viewportWidth,
    scrollLeft,
    columnWidthPreview: columnWidthPreviewRef,
  });

  const windowController = useRowWindowController({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    prefetchEnabled: options.prefetchEnabled,
  });

  const viewportScroll = useGridViewportScroll({
    viewportRef,
    viewportWidth,
    scrollLeft,
    rowCount: windowController.rowCount,
    rowHeight: options.rowHeight,
    resolvedColumns: columnLayout.resolvedColumns,
    columnSplit: columnLayout.columnSplit,
    horizontalMetrics: columnLayout.horizontalMetrics,
    onViewportResized: columnLayout.measureColumns,
  });

  const editController = useGridEditController({
    source: sourceRef,
    containerId: containerIdRef,
    registry: options.editorRegistry,
    getRow: rowIndex => windowController.getRow(rowIndex),
    applyConfirmedWrite: (rowId, columnId, value, version) => {
      windowController.applyConfirmedCellWrite(rowId, columnId, value, version);
    },
    refreshAfterMissingRow: () => {
      windowController.reset();
      requestCurrentWindow();
    },
    refreshAfterStructuredWrite: () => {
      windowController.reset();
      requestCurrentWindow();
    },
    translate: options.translate,
  });

  const virtualColumnIds = computed(() =>
    columnLayout.virtualColumns.value.map(entry => entry.column.id)
  );

  const selectionAndKeyboard = useGridSelectionAndKeyboard({
    viewportRef,
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    rowCount: windowController.rowCount,
    windowRevision: windowController.revision,
    geometry: viewportScroll.geometry,
    rowWindow: viewportScroll.rowWindow,
    allColumnIds: columnLayout.allColumnIds,
    columnIndexById: columnLayout.columnIndexById,
    columnById: columnLayout.columnById,
    columnSplit: columnLayout.columnSplit,
    virtualColumnIds,
    resolveRowIdAt: rowIndex => windowController.getRow(rowIndex)?.rowId ?? null,
    revealCell: viewportScroll.revealCell,
    applyLogicalScrollTop: viewportScroll.applyLogicalScrollTop,
    editController,
    editorRegistry: options.editorRegistry,
    onCopyRequested: () => {
      void copyController.copySelection();
    },
    onCutRequested: () => {
      void cutSelection();
    },
    onClearRequested: () => {
      void pasteAndFill.clearSelection();
    },
  });

  const copyController = useGridCopyController({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    resolvedColumns: columnLayout.resolvedColumns,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    getCachedRow: rowIndex => windowController.getRow(rowIndex),
    isRangeLoaded: (first, last, columnIds) =>
      windowController.isRangeLoaded(first, last, columnIds),
    clipboardWriter: options.clipboardWriter,
    limits: options.copyLimits,
    translate: options.translate,
  });

  const activeCellRef = computed(() => selectionAndKeyboard.selectionState.value.active);
  const hiddenColumnsRef = computed(() => options.hiddenColumns?.value ?? []);

  const pasteAndFill = useGridPasteAndFill({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    rowCount: windowController.rowCount,
    resolvedColumns: columnLayout.resolvedColumns,
    columnIndexById: columnLayout.columnIndexById,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    activeCell: activeCellRef,
    getCachedRow: rowIndex => windowController.getRow(rowIndex),
    isRangeLoaded: (first, last, columnIds) =>
      windowController.isRangeLoaded(first, last, columnIds),
    applyConfirmedCellWrite: (rowId, columnId, value, version) =>
      windowController.applyConfirmedCellWrite(rowId, columnId, value, version),
    selectRangeBounds: selectionAndKeyboard.selectRangeBounds,
    revealCell: viewportScroll.revealCell,
    refreshAfterStructuredWrite: () => {
      windowController.reset();
      requestCurrentWindow();
    },
    limits: options.pasteLimits,
    translate: options.translate,
  });

  const structureOps = useGridStructureOps({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    rowCount: windowController.rowCount,
    resolvedColumns: columnLayout.resolvedColumns,
    allColumnIds: columnLayout.allColumnIds,
    hiddenColumns: hiddenColumnsRef,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    activeCell: activeCellRef,
    getCachedRow: rowIndex => windowController.getRow(rowIndex),
    getLoadedRowRange: () => ({
      first: viewportScroll.rowWindow.value.renderFirst,
      last: viewportScroll.rowWindow.value.renderLast,
    }),
    refreshWindow: () => {
      windowController.reset();
      requestCurrentWindow();
    },
    focusRowById: async rowId => {
      const located = await sourceRef.value.locate(
        {
          containerId: containerIdRef.value,
          ...(filterRef.value ? { filter: filterRef.value } : {}),
          sorts: sortsRef.value,
        },
        rowId
      );
      if (located !== null) {
        selectionAndKeyboard.scrollToRow(located);
      }
    },
    translate: options.translate,
  });

  const columnMenu = useGridColumnMenu({
    source: sourceRef,
    containerId: containerIdRef,
    resolvedColumns: columnLayout.resolvedColumns,
    hiddenColumns: hiddenColumnsRef,
    getLayoutTarget: structureOps.currentLayoutTarget,
    updateLayoutRevision: structureOps.updateLayoutRevision,
    hideColumn: structureOps.hideColumn,
    restoreHiddenColumn: structureOps.restoreHiddenColumn,
    refreshWindow: () => {
      windowController.reset();
      requestCurrentWindow();
    },
    translate: options.translate,
  });

  watch(structureOps.columnWidthPreview, preview => {
    columnWidthPreviewRef.value = preview;
  });

  function isEditingDomInput(): boolean {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    return Boolean(
      editController.session.value &&
        (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
    );
  }

  async function cutSelection(): Promise<boolean> {
    const bounds = selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return false;
    const targetBounds = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    // 剪切必须先成功写入剪贴板，再经同一条 writeCells 批次清格；复制失败或取消时不得清空原值。
    const copied = await copyController.copySelection();
    if (!copied) return false;
    return pasteAndFill.clearBounds(targetBounds);
  }

  function onViewportCopy(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    void copyController.handleNativeCopyEvent(event);
  }

  function onViewportCut(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    const bounds = selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return;
    const targetBounds = {
      startRow: bounds.startRow,
      endRow: bounds.endRow,
      startCol: bounds.startCol,
      endCol: bounds.endCol,
    };
    void copyController.handleNativeCopyEvent(event).then(copied => {
      if (copied) void pasteAndFill.clearBounds(targetBounds);
    });
  }

  function onViewportPaste(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    pasteAndFill.handleNativePasteEvent(event);
  }

  function isFillHandleCell(rowIndex: number, columnIndex: number): boolean {
    if (editController.session.value) return false;
    const bounds = selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return false;
    return bounds.endRow === rowIndex && bounds.endCol === columnIndex;
  }

  const renderedRows = computed(() => {
    void windowController.revision.value;
    return viewportScroll.rowWindow.value.items.map(slot => ({
      slot,
      record: windowController.getRow(slot.index),
    }));
  });

  function requestCurrentWindow(): void {
    const { visibleFirst, visibleLast, renderFirst, renderLast } = viewportScroll.rowWindow.value;
    if (renderLast >= renderFirst) {
      windowController.syncViewport({
        visibleFirst,
        visibleLast,
        renderFirst,
        renderLast,
        columnIds: columnLayout.projectedColumnIds.value,
      });
    }
  }

  watch(
    [
      () => viewportScroll.rowWindow.value.visibleFirst,
      () => viewportScroll.rowWindow.value.visibleLast,
      () => viewportScroll.rowWindow.value.renderFirst,
      () => viewportScroll.rowWindow.value.renderLast,
      columnLayout.projectedColumnSignature,
      () => windowController.rowCount.value,
    ],
    requestCurrentWindow,
    { immediate: true }
  );

  watch(options.prefetchEnabled, enabled => {
    windowController.setPrefetchEnabled(enabled);
  });

  watch([sourceRef, containerIdRef], () => {
    copyController.cancelCopy();
    pasteAndFill.clearIssues();
    structureOps.clearNotice();
    columnMenu.resetAll();
    editController.cancelEdit();
    viewportScroll.resetScrollPosition();
    selectionAndKeyboard.resetSelection();
    windowController.reset();
    requestCurrentWindow();
  });

  watch([filterRef, sortsRef], () => {
    copyController.cancelCopy();
    pasteAndFill.clearIssues();
    structureOps.clearNotice();
    windowController.reset();
    requestCurrentWindow();
    void selectionAndKeyboard.relocateSelectionByStableIds();
  });

  async function writeCellValue(
    rowIndex: number,
    columnId: string,
    value: JsonValue
  ): Promise<boolean> {
    const row = windowController.getRow(rowIndex);
    if (!row) return false;
    const receipt = await sourceRef.value.writeCell({
      containerId: containerIdRef.value,
      rowId: row.rowId,
      columnId,
      expectedVersion: row.version,
      value,
    });
    if (!receipt.ok) return false;
    windowController.applyConfirmedCellWrite(row.rowId, columnId, value, receipt.result.version);
    return true;
  }

  function isVisibleRangeLoaded(): boolean {
    const { visibleFirst, visibleLast } = viewportScroll.rowWindow.value;
    return windowController.isRangeLoaded(
      visibleFirst,
      visibleLast,
      columnLayout.visibleColumnIds.value
    );
  }

  function locateEditedCell(): void {
    const session = editController.session.value;
    if (!session) return;
    const colIndex = columnLayout.columnIndexById.value.get(session.columnId) ?? 0;
    selectionAndKeyboard.selectRangeBounds({
      startRow: session.rowIndex,
      endRow: session.rowIndex,
      startCol: colIndex,
      endCol: colIndex,
    });
    viewportScroll.revealCell(session.rowIndex, colIndex);
  }

  function onBodyMouseDownWithDrag(event: MouseEvent): void {
    const target = event.target;
    if (target instanceof Element) {
      const dragHandle = target.closest<HTMLElement>('[data-row-drag-handle="true"]');
      if (dragHandle && dragHandle.dataset.rowIndex !== undefined) {
        const rowIndex = Number(dragHandle.dataset.rowIndex);
        if (Number.isSafeInteger(rowIndex)) {
          event.preventDefault();
          structureOps.onRowDragHandleMouseDown(rowIndex, event);
          return;
        }
      }
    }
    void selectionAndKeyboard.onBodyMouseDown(event);
  }

  return {
    viewportRef,
    resolvedColumns: columnLayout.resolvedColumns,
    columnSplit: columnLayout.columnSplit,
    frozenLeftRegistration: columnLayout.frozenLeftRegistration,
    virtualColumns: columnLayout.virtualColumns,
    horizontalMetrics: columnLayout.horizontalMetrics,
    geometry: viewportScroll.geometry,
    viewportHeight: viewportScroll.viewportHeight,
    physicalScrollTop: viewportScroll.physicalScrollTop,
    scrollLeft,
    rowWindow: viewportScroll.rowWindow,
    renderedRows,
    rowCount: windowController.rowCount,
    isActiveCellMounted: selectionAndKeyboard.isActiveCellMounted,
    editController,
    copyController,
    pasteAndFill,
    structureOps,
    columnMenu,
    hiddenColumns: hiddenColumnsRef,
    sorts: sortsRef,
    selectionState: selectionAndKeyboard.selectionState,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    onViewportScroll: viewportScroll.onViewportScroll,
    onViewportWheel: viewportScroll.onViewportWheel,
    onViewportKeydown: selectionAndKeyboard.onViewportKeydown,
    onViewportCopy,
    onViewportCut,
    onViewportPaste,
    onFillHandleMouseDown: pasteAndFill.onFillHandleMouseDown,
    getCellIssue: pasteAndFill.getCellIssue,
    isCellInFillPreview: pasteAndFill.isCellInFillPreview,
    isFillHandleCell,
    onViewportFocusIn: selectionAndKeyboard.onViewportFocusIn,
    onViewportFocusOut: selectionAndKeyboard.onViewportFocusOut,
    onBodyMouseDown: onBodyMouseDownWithDrag,
    onBodyDoubleClick: selectionAndKeyboard.onBodyDoubleClick,
    handleEditorCommit: selectionAndKeyboard.handleEditorCommit,
    commitDirectValueAndMove: selectionAndKeyboard.commitDirectValueAndMove,
    handleEditorCancel: selectionAndKeyboard.handleEditorCancel,
    locateEditedCell,
    handleConflictUseMine: selectionAndKeyboard.handleConflictUseMine,
    handleConflictUseLatest: selectionAndKeyboard.handleConflictUseLatest,
    handleEditorBlurOutside: selectionAndKeyboard.handleEditorBlurOutside,
    isGridCellActive: selectionAndKeyboard.isGridCellActive,
    isGridCellSelected: selectionAndKeyboard.isGridCellSelected,
    exposed: {
      getVisibleRowRange: viewportScroll.getVisibleRowRange,
      isVisibleRangeLoaded,
      getScrollMetrics: viewportScroll.getScrollMetrics,
      getHorizontalMetrics: () => columnLayout.horizontalMetrics.value,
      getMountedColumnCount: () =>
        (columnLayout.columnSplit.value.frozenLeftColumn ? 1 : 0) +
        columnLayout.virtualColumns.value.length +
        (columnLayout.columnSplit.value.actionColumnWidth > 0 ? 1 : 0),
      getActiveRowIndex: () => selectionAndKeyboard.selectionState.value.active?.rowIndex ?? 0,
      getSelectionState: () => selectionAndKeyboard.selectionState.value,
      getSelectionBounds: () => selectionAndKeyboard.selectionBounds.value,
      getEditSession: () => editController.session.value,
      resolveConflictUseMine: editController.resolveConflictUseMine,
      resolveConflictUseLatest: editController.resolveConflictUseLatest,
      getCopyState: () => copyController.state.value,
      copySelection: copyController.copySelection,
      cancelCopy: copyController.cancelCopy,
      getPasteState: () => pasteAndFill.state.value,
      pasteClipboardData: pasteAndFill.pasteClipboardData,
      clearSelection: pasteAndFill.clearSelection,
      cutSelection,
      fillToCell: pasteAndFill.fillToCell,
      clearPasteIssues: pasteAndFill.clearIssues,
      getStructureNotice: () => structureOps.noticeMessage.value,
      clearStructureNotice: structureOps.clearNotice,
      resizeColumn: structureOps.commitColumnWidth,
      autoFitColumnWidth: structureOps.autoFitColumnWidth,
      reorderColumns: structureOps.reorderColumns,
      hideColumn: structureOps.hideColumn,
      restoreHiddenColumn: structureOps.restoreHiddenColumn,
      openColumnMenu: columnMenu.openColumnMenu,
      openHiddenColumnsMenu: columnMenu.openHiddenColumnsMenu,
      openRenameDialog: columnMenu.openRenameDialog,
      openOptionsDialog: columnMenu.openOptionsDialog,
      openChangeTypeDialog: columnMenu.openChangeTypeDialog,
      openRemoveDialog: columnMenu.openRemoveDialog,
      undoLastColumnChange: columnMenu.undoLastColumnChange,
      getColumnDialog: () => columnMenu.activeDialog.value,
      getPendingColumnUndo: () => columnMenu.pendingUndo.value,
      insertRowBelowActive: structureOps.insertRowBelowActive,
      deleteSelectedRows: structureOps.deleteSelectedRows,
      getPendingRowRestore: () => structureOps.pendingRowRestore.value,
      restoreLastDeletedRows: structureOps.restoreLastDeletedRows,
      reorderRowsByIndices: structureOps.reorderRowsByIndices,
      getRequestCount: () => windowController.getStats().totalRequests,
      getCacheStats: () => windowController.getStats(),
      scrollToFraction: viewportScroll.scrollToFraction,
      scrollToRow: selectionAndKeyboard.scrollToRow,
      scrollToHorizontalFraction: viewportScroll.scrollToHorizontalFraction,
      stepRow: selectionAndKeyboard.stepRow,
      writeCellValue,
    },
  };
}
