import type { JsonValue } from '@app/schemas';
import { computed, shallowRef, watch, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type {
  BaseGridColumn,
  BaseGridRowHeight,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import { useGridColumnLayout } from './useGridColumnLayout';
import { useGridCopyController } from './useGridCopyController';
import { useGridEditController } from './useGridEditController';
import { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import { useGridViewportScroll } from './useGridViewportScroll';
import { useRowWindowController } from './useRowWindowController';

export interface GridRuntimeOptions {
  readonly table: Ref<BaseGridTableSource>;
  readonly columns: Ref<readonly BaseGridColumn[] | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly rowHeight: Ref<BaseGridRowHeight>;
  readonly prefetchEnabled: Ref<boolean>;
  readonly clipboardWriter?: Ref<GridClipboardWriter | undefined>;
  readonly copyLimits?: GridCopyLimits;
}

/**
 * 网格运行时薄装配层：按职责组合列布局、窗口缓存、视口滚动、选区键盘与就地编辑。
 */
export function useGridRuntime(options: GridRuntimeOptions) {
  const viewportRef = shallowRef<HTMLDivElement | null>(null);
  const viewportWidth = shallowRef(0);
  const scrollLeft = shallowRef(0);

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
    onCopyRequested: () => {
      void copyController.copySelection();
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
  });

  function onViewportCopy(event: ClipboardEvent): void {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      editController.session.value &&
      (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
    ) {
      return;
    }
    copyController.handleNativeCopyEvent(event);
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
    editController.cancelEdit();
    viewportScroll.resetScrollPosition();
    selectionAndKeyboard.resetSelection();
    windowController.reset();
  });

  watch([filterRef, sortsRef], () => {
    copyController.cancelCopy();
    windowController.reset();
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
    renderedRows,
    rowCount: windowController.rowCount,
    isActiveCellMounted: selectionAndKeyboard.isActiveCellMounted,
    editController,
    copyController,
    selectionState: selectionAndKeyboard.selectionState,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    onViewportScroll: viewportScroll.onViewportScroll,
    onViewportWheel: viewportScroll.onViewportWheel,
    onViewportKeydown: selectionAndKeyboard.onViewportKeydown,
    onViewportCopy,
    onViewportFocusIn: selectionAndKeyboard.onViewportFocusIn,
    onViewportFocusOut: selectionAndKeyboard.onViewportFocusOut,
    onBodyMouseDown: selectionAndKeyboard.onBodyMouseDown,
    onBodyDoubleClick: selectionAndKeyboard.onBodyDoubleClick,
    handleEditorCommit: selectionAndKeyboard.handleEditorCommit,
    handleEditorCancel: selectionAndKeyboard.handleEditorCancel,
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
      getCopyState: () => copyController.state.value,
      copySelection: copyController.copySelection,
      cancelCopy: copyController.cancelCopy,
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
