import { reportDirectCellWrite } from '../../../shared/orchestration/reportDirectCellWrite';
import { useGridRecordActions } from './useGridRecordActions';
import { useGridClipboardActions } from './useGridClipboardActions';
import { useGridDataWindow } from './useGridDataWindow';
import type { GridRuntimeOptions } from '../definitions/gridRuntime';
export type { GridRuntimeOptions, GridRenderedRowItem } from '../definitions/gridRuntime';
import type { JsonValue } from '@app/schemas';
import { clamp } from '@linnya/foundation';
import { computed, shallowRef, watch } from 'vue';
import {
  isStructuredColumnType,
} from '../functions/cellValueParsing';
import {
  nearestGroupedDataIndex,
} from '../functions/gridGrouping';
import { createFlatRowAxis, createGroupedRowAxis } from '../functions/gridRowAxis';
import { useGridBatchActions } from './useGridBatchActions';
import { useGridColumnMenu } from './useGridColumnMenu';
import { useGridCopyController } from './useGridCopyController';
import { useGridEditController } from './useGridEditController';
import { useGridFind } from './useGridFind';
import { useGridImageDrop } from './useGridImageDrop';
import { useGridFileDrop } from './useGridFileDrop';
import { useGridPasteAndFill } from './useGridPasteAndFill';
import { useGridRowSelection } from './useGridRowSelection';
import { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import { useGridStatistics } from './useGridStatistics';
import { useGridStructureOps } from './useGridStructureOps';
import { useGridInlineCreation } from './useGridInlineCreation';
import { useTableUndoHistory } from './useTableUndoHistory';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import { listRelationTargetTables } from '../functions/gridLinkedRow';
import { countTableRows, readTableRowsById } from '../../rowWindowTransport';
import { windowRowTitle } from '../functions/gridBatchSetValues';

/**
 * 网格运行时薄装配层：按职责组合列布局、窗口缓存、视口滚动、选区键盘与就地编辑。
 */
export function useGridRuntime(options: GridRuntimeOptions) {
  let notifyStatisticsDataChanged: (() => void) | null = null;
  const {
    viewportRef, scrollLeft, columnWidthPreviewRef, sourceRef, containerIdRef, filterRef, sortsRef,
    windowRevision, groupColumnIdRef, viewIdRef, displayGrouped, columnLayout, optimisticMove,
    windowController, grouping, effectiveRowCount, effectiveRevision, getRowAtFlatIndex, pendingRemovedColumnIds,
    applyConfirmedWriteUnified, refreshActiveRows, viewportScroll, renderedRows, requestCurrentWindow,
    totalRecordCount, isCountLoaded, isResultFiltered, isVisibleRangeLoaded,
  } = useGridDataWindow({
    ...options,
    selection: () => selectionAndKeyboard,
    onStatisticsDataChanged: () => notifyStatisticsDataChanged?.(),
  });
  let touchedStructuredInUndo = false;
  let getLayoutRevisionForUndo = (): number => sourceRef.value.layoutTarget?.expectedLayoutRevision ?? 0;
  let updateLayoutRevisionForUndo = (_revision: number): void => {};
  const undoHistory = useTableUndoHistory({
    containerId: containerIdRef,
    source: sourceRef,
    translate: options.translate,
    getLayoutRevision: () => getLayoutRevisionForUndo(),
    updateLayoutRevision: revision => updateLayoutRevisionForUndo(revision),
    onApplyConfirmedCellWrite: (rowId, columnId, value, version) => {
      applyConfirmedWriteUnified(rowId, columnId, value, version);
      const col = columnLayout.columnById.value.get(columnId);
      if (col && isStructuredColumnType(col.type)) {
        touchedStructuredInUndo = true;
      }
    },
    onAfterApply: ({ structural, restoredDelete, removedColumnIds, restoredColumnIds, changedCells }) => {
      for (const columnId of removedColumnIds) pendingRemovedColumnIds.add(columnId);
      for (const columnId of restoredColumnIds) pendingRemovedColumnIds.delete(columnId);
      if (restoredDelete) {
        structureOps.clearPendingRowRestore();
      }
      const needRefresh = structural || touchedStructuredInUndo;
      touchedStructuredInUndo = false;
      if (needRefresh) {
        refreshActiveRows();
      } else {
        requestCurrentWindow();
      }
      void selectChangedCells(changedCells);
    },
  });

  const editController = useGridEditController({
    onDirectWriteResult: reportDirectCellWrite,
    source: sourceRef,
    tableRows: options.tableRows,
    containerId: containerIdRef,
    registry: options.editorRegistry,
    getRow: getRowAtFlatIndex,
    applyConfirmedWrite: (rowId, columnId, value, version) => {
      applyConfirmedWriteUnified(rowId, columnId, value, version);
    },
    onCellWriteCommitted: edit => {
      undoHistory.recordStep({ kind: 'cellWrites', cells: [edit] });
    },
    refreshAfterMissingRow: refreshActiveRows,
    refreshAfterStructuredWrite: refreshActiveRows,
    translate: options.translate,
  });

  const virtualColumnIds = computed(() =>
    columnLayout.virtualColumns.value.map(entry => entry.column.id)
  );
  const rowAxis = computed(() => displayGrouped.value
    ? createGroupedRowAxis(grouping.sections.value)
    : createFlatRowAxis(effectiveRowCount.value));

  const selectionAndKeyboard = useGridSelectionAndKeyboard({
    viewportRef,
    rowCount: effectiveRowCount,
    windowRevision: effectiveRevision,
    geometry: viewportScroll.geometry,
    rowWindow: viewportScroll.rowWindow,
    allColumnIds: columnLayout.allColumnIds,
    columnIndexById: columnLayout.columnIndexById,
    columnById: columnLayout.columnById,
    columnSplit: columnLayout.columnSplit,
    virtualColumnIds,
    nearestDataIndex: rowIndex => displayGrouped.value
      ? nearestGroupedDataIndex(grouping.sections.value, rowIndex)
      : effectiveRowCount.value ? clamp(rowIndex, 0, effectiveRowCount.value - 1) : null,
    rowAxis,
    resolveRowIdAt: rowIndex => getRowAtFlatIndex(rowIndex)?.rowId ?? null,
    onOpenCell: options.onOpenCell,
    onLockedCellEditAttempt: column => {
      columnMenu.requestUnlockColumn(column);
    },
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
    onFillDownRequested: () => {
      void pasteAndFill.fillDownSelection();
    },
    onInsertRowBelowRequested: () => {
      void insertRowBelowActiveAndSelectFirstCell();
    },
    onFindRequested: () => {
      gridFind.openFind();
    },
    onOpenRowDetailRequested: (_rowIndex, rowId) => {
      options.onOpenRowDetail?.(rowId);
    },
  });

  function locateDisplayedRow(index: number) {
    if (!displayGrouped.value) return { index: optimisticMove.sourceIndex(index) };
    const entry = grouping.resolveFlatRow(index, optimisticMove.sourceIndex);
    return entry?.kind === 'data' ? entry.address : undefined;
  }
  const copyController = useGridCopyController({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    resolvedColumns: columnLayout.resolvedColumns,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    locateRow: locateDisplayedRow,
    getCachedRow: getRowAtFlatIndex,
    isRangeLoaded: (first, last, columnIds) =>
      displayGrouped.value
        ? grouping.isRangeLoaded(first, last, columnIds)
        : windowController.isRangeLoaded(first, last, columnIds),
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
    rowCount: effectiveRowCount,
    resolvedColumns: columnLayout.resolvedColumns,
    columnIndexById: columnLayout.columnIndexById,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    activeCell: activeCellRef,
    locateRow: locateDisplayedRow,
    getCachedRow: getRowAtFlatIndex,
    isRangeLoaded: (first, last, columnIds) =>
      displayGrouped.value
        ? grouping.isRangeLoaded(first, last, columnIds)
        : windowController.isRangeLoaded(first, last, columnIds),
    applyConfirmedCellWrite: applyConfirmedWriteUnified,
    selectRangeBounds: selectionAndKeyboard.selectRangeBounds,
    revealCell: viewportScroll.revealCell,
    refreshAfterStructuredWrite: refreshActiveRows,
    refreshWindow: refreshActiveRows,
    onBatchWriteCommitted: cells => {
      undoHistory.recordStep({ kind: 'cellWrites', cells });
    },
    onPasteAppendCommitted: payload => {
      undoHistory.recordStep({
        kind: 'pasteAppend',
        existingCells: payload.existingCells,
        createdRows: payload.createdRows,
      });
    },
    limits: options.pasteLimits,
    translate: options.translate,
  });

  const {
    focusRowById, focusCellById, selectChangedCells, insertRowBelowActiveAndSelectFirstCell, runRecordAction,
    addingGroupKeyId, canAddRowInGroup, createRowInGroup,
  } = useGridRecordActions({
    table: options.table, sourceRef, containerIdRef,
    columns: computed(() => columnLayout.resolvedColumns.value),
    openRowDetail: options.onOpenRowDetail,
    displayGrouped, groupColumnIdRef, grouping,
    selectionAndKeyboard, requestCurrentWindow, windowController, editController, columnLayout,
    structure: () => structureOps, reportError: message => columnMenu.showNotice(message, true),
    translate: options.translate,
  });

  const structureOps = useGridStructureOps({
    table: options.table,
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    rowCount: effectiveRowCount,
    resolvedColumns: columnLayout.resolvedColumns,
    allColumnIds: columnLayout.allColumnIds,
    hiddenColumns: hiddenColumnsRef,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    activeCell: activeCellRef,
    getCachedRow: getRowAtFlatIndex,
    getLoadedRowRange: () => ({
      first: viewportScroll.rowWindow.value.renderFirst,
      last: viewportScroll.rowWindow.value.renderLast,
    }),
    refreshWindow: refreshActiveRows,
    beginRowMove: plan => optimisticMove.begin(plan, refreshActiveRows),
    getGroupReorderScope(rowIndex) {
      if (!displayGrouped.value) return;
      const groups = grouping.visibleRowGroups.value;
      const row = grouping.resolveFlatRow(rowIndex);
      if (!groups || row?.kind !== 'data') return;
      return {
        section: row.section,
        group: { columnId: groups.columnId, key: row.section.key },
      };
    },
    focusContent,
    focusRowById: async rowId => {
      await focusRowById(rowId);
    },
    openRowDetail: options.onOpenRowDetail,
    onRowAdded: row => {
      undoHistory.recordStep({
        kind: 'addRows',
        rows: [{ rowId: row.rowId, baseVersion: 0, version: row.version }],
      });
    },
    onRowsDeleted: rows => {
      undoHistory.recordStep({ kind: 'deleteRows', rows });
    },
    onRowsMoved: payload => {
      undoHistory.recordStep({
        kind: 'moveRows',
        rows: payload.rows,
        previousAfterRowId: payload.previousAfterRowId,
        nextAfterRowId: payload.nextAfterRowId,
      });
    },
    translate: options.translate,
  });

  const gridFind = useGridFind({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    resolvedColumns: columnLayout.resolvedColumns,
    isGrouped: displayGrouped,
    groupColumnId: groupColumnIdRef,
    groupSections: grouping.sections,
    expandGroup: grouping.expandGroup,
    scrollToFlatRow: flatIdx => selectionAndKeyboard.scrollToRow(flatIdx),
  });

  const rowSelection = useGridRowSelection({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    isGrouped: displayGrouped,
    groupColumnId: groupColumnIdRef,
    locateRow: locateDisplayedRow,
    totalRecordCount,
    totalFlatRowCount: effectiveRowCount,
    allColumnIds: columnLayout.allColumnIds,
    getCachedRowAtFlatIndex: getRowAtFlatIndex,
    translate: options.translate,
  });

  const batch = useGridBatchActions({
    sourceRef, containerIdRef, displayGrouped, viewportRef, rowSelection, columnLayout, copyController,
    titleColumnId: options.titleColumnId,
    structureOps, undoHistory, applyConfirmedWriteUnified, refreshActiveRows,
    notifyStatisticsDataChanged: () => notifyStatisticsDataChanged?.(),
    copyLimits: options.copyLimits, translate: options.translate,
  });

  const pendingRevealColumnId = shallowRef<string | null>(null);
  watch(
    [columnLayout.resolvedColumns, pendingRevealColumnId],
    ([cols, colId]) => {
      if (!colId || !cols.some(col => col.id === colId)) return;
      if (revealColumnById(colId)) {
        pendingRevealColumnId.value = null;
      }
    },
    { flush: 'post' }
  );

  getLayoutRevisionForUndo = () => structureOps.currentLayoutTarget().expectedLayoutRevision;
  updateLayoutRevisionForUndo = revision => structureOps.updateLayoutRevision(revision);

  const columnMenu = useGridColumnMenu({
    source: sourceRef,
    containerId: containerIdRef,
    resolvedColumns: columnLayout.resolvedColumns,
    hiddenColumns: hiddenColumnsRef,
    frozenColumnCount: options.frozenColumnCount,
    sorts: sortsRef,
    groupColumnId: groupColumnIdRef,
    onUpdateOrder: options.onUpdateOrder,
    onUpdateGroup: options.onUpdateGroup,
    onUpdateFrozenColumnCount: options.onUpdateFrozenColumnCount,
    onFilterByColumn: options.onFilterByColumn,
    filter: computed(() => options.filter?.value ?? filterRef.value),
    onUpdateFilter: options.onUpdateFilter,
    onManageIngestSource: options.onManageIngestSource,
    onInsertColumn: options.onInsertColumn,
    onColumnDuplicated: columnId => {
      pendingRevealColumnId.value = columnId;
    },
    onColumnRemoved: columnId => {
      pendingRemovedColumnIds.add(columnId);
    },
    onRecordColumnUndo: step => {
      undoHistory.recordStep(step);
    },
    onRestoreGridFocus: () => {
      focusActiveCell();
    },
    getLayoutTarget: structureOps.currentLayoutTarget,
    updateLayoutRevision: structureOps.updateLayoutRevision,
    hideColumn: structureOps.hideColumn,
    restoreHiddenColumn: structureOps.restoreHiddenColumn,
    refreshWindow: refreshActiveRows,
    translate: options.translate,
    countTableRows,
    focusCell: focusCellById,
    // 重复值提示里的行名与批量冲突提示共用记录标题列规则。
    readRowTitles: async rowIds => {
      const titleColumnId = options.titleColumnId.value;
      if (!titleColumnId) return new Map();
      const rows = await readTableRowsById(containerIdRef.value, [titleColumnId], rowIds);
      return new Map(rows.map(row => [row.rowId, windowRowTitle(row, titleColumnId)]));
    },
    listRelationTables: columnId => listRelationTargetTables(options.table.value, columnId),
    // 目标表一定在本工作区的树上，项目由宿主按节点找，不用这里传。
    openRelationTable: async table => {
      await getWorkspaceNavigationPort().openDocumentTarget({
        type: 'base',
        projectId: null,
        documentId: table.id,
        displayName: table.name,
      });
    },
  });

  const statistics = useGridStatistics({
    source: sourceRef,
    containerId: containerIdRef,
    windowRevision,
    filter: filterRef,
    sorts: sortsRef,
    resolvedColumns: columnLayout.resolvedColumns,
    savedStatistics: computed(() => options.table.value.statistics),
    getLayoutTarget: structureOps.currentLayoutTarget,
    updateLayoutRevision: structureOps.updateLayoutRevision,
    translate: options.translate,
  });
  notifyStatisticsDataChanged = statistics.notifyDataChanged;

  watch(structureOps.columnWidthPreview, preview => {
    columnWidthPreviewRef.value = preview;
  });

  // 列选项等元数据变化时，同步更新打开中编辑会话里的列快照。
  watch(columnLayout.resolvedColumns, cols => {
    const active = editController.session.value;
    if (!active) return;
    const live = cols.find(col => col.id === active.columnId);
    if (live) editController.syncSessionColumn(live);
  });

  const { creatingInlineOption, creatingLinkedRow, createLinkedRowInSession, createInlineOption } =
    useGridInlineCreation({
      table: options.table, translate: options.translate, sourceRef, containerIdRef, editController,
      selectionAndKeyboard, viewportRef, columnMenu, columnLayout, undoHistory, getRowAtFlatIndex,
      applyConfirmedWriteUnified, refreshActiveRows,
    });

  const imageDrop = useGridImageDrop({
    table: options.table,
    translate: options.translate,
    columnById: columnLayout.columnById,
    getRow: getRowAtFlatIndex,
    writeCell: writeCellValue,
  });
  const { imageUploadNotice, clearImageUploadNotice, uploadImagesToCell } = imageDrop;
  const fileDrop = useGridFileDrop({
    viewportRef,
    columnById: columnLayout.columnById,
    getRow: getRowAtFlatIndex,
    writeCell: writeCellValue,
  });
  // 图片列收图片文件（上传保管），文件列收文件位置（只记路径）；同一次拖动只归其中一种。
  function onBodyDragOver(event: DragEvent): void {
    if (fileDrop.onDragOver(event)) return;
    imageDrop.onBodyDragOver(event);
  }
  function onBodyDragLeave(event: DragEvent): void {
    fileDrop.onDragLeave();
    imageDrop.onBodyDragLeave(event);
  }
  function onBodyDrop(event: DragEvent): void {
    if (fileDrop.onDrop(event)) return;
    imageDrop.onBodyDrop(event);
  }
  // 两种拖入共用格子上的“拖入中”外观（data-image-drop-active）。
  const isCellImageDropTarget = (rowIndex: number, columnId: string) =>
    imageDrop.isCellImageDropTarget(rowIndex, columnId) || fileDrop.isCellFileDropTarget(rowIndex, columnId);

  const { cutSelection, onViewportCopy, onViewportCut, onViewportPaste, fillPreviewBounds, isFillHandleCell } =
    useGridClipboardActions({
      editController, selectionAndKeyboard, copyController, pasteAndFill, columnLayout, uploadImagesToCell,
      pasteFilesIntoCell: fileDrop.onPasteFiles,
    });

  watch([containerIdRef, viewIdRef], ([nextContainerId], [prevContainerId, prevViewId]) => {
    copyController.cancelCopy();
    pasteAndFill.clearIssues();
    structureOps.clearNotice();
    if (nextContainerId !== prevContainerId) {
      pendingRemovedColumnIds.clear();
      columnMenu.resetAll();
    } else if (prevViewId !== null) {
      // 新表第一次改设置才存下默认视图，视图 ID 从空变成有值不是切换视图，正在连续勾选的菜单不能关。
      columnMenu.closeMenu();
    }
    editController.cancelEdit();
    selectionAndKeyboard.resetSelection();
  });

  watch([filterRef, sortsRef], () => {
    copyController.cancelCopy();
    pasteAndFill.clearIssues();
    structureOps.clearNotice();
  });

  async function writeCellValue(
    rowIndex: number,
    columnId: string,
    value: JsonValue
  ): Promise<boolean> {
    const row = getRowAtFlatIndex(rowIndex);
    if (!row) return false;
    return editController.writeDirectValue(row, columnId, value);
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

  let pointerHandledRowHandle: HTMLElement | null = null;

  function consumePointerHandledRowHandle(anchorEl: HTMLElement | null): boolean {
    if (!anchorEl || pointerHandledRowHandle !== anchorEl) return false;
    pointerHandledRowHandle = null;
    return true;
  }

  function onBodyMouseDownWithDrag(event: MouseEvent): void {
    const target = event.target;
    if (target instanceof Element) {
      const dragHandle = target.closest<HTMLElement>('[data-row-drag-handle="true"]');
      if (dragHandle && dragHandle.dataset.rowIndex !== undefined) {
        const rowIndex = Number(dragHandle.dataset.rowIndex);
        if (Number.isSafeInteger(rowIndex)) {
          event.preventDefault();
          pointerHandledRowHandle = dragHandle;
          structureOps.onRowDragHandleMouseDown(rowIndex, event, {
            canDrag: Boolean(sourceRef.value.operations?.moveRow),
            onClick: () => {
              options.onOpenRowMenuFromHandle?.(rowIndex, getRowAtFlatIndex(rowIndex), dragHandle);
            },
          });
          return;
        }
      }
    }
    void selectionAndKeyboard.onBodyMouseDown(event);
  }

  function focusContent(): void {
    viewportRef.value?.focus({ preventScroll: true });
  }

  function focusActiveCell(): boolean {
    const viewport = viewportRef.value;
    if (!viewport) return false;
    const activeCell = viewport.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
    if (activeCell) {
      activeCell.focus({ preventScroll: true });
      return true;
    }
    viewport.focus({ preventScroll: true });
    return true;
  }

  function ensureRowActiveForDetail(rowIndex: number): void {
    const current = selectionAndKeyboard.selectionState.value.active;
    if (current && current.rowIndex === rowIndex) return;
    selectionAndKeyboard.selectRangeBounds({
      startRow: rowIndex,
      endRow: rowIndex,
      startCol: 0,
      endCol: 0,
    });
  }

  function revealColumnById(columnId: string): boolean {
    const colIndex = columnLayout.columnIndexById.value.get(columnId);
    if (colIndex === undefined) return false;
    viewportScroll.revealCell(null, colIndex);
    return true;
  }

  return {
    viewportRef,
    resolvedColumns: columnLayout.resolvedColumns,
    columnSplit: columnLayout.columnSplit,
    frozenLeftEntries: columnLayout.frozenLeftEntries,
    frozenLeftRegistration: columnLayout.frozenLeftRegistration,
    virtualColumns: columnLayout.virtualColumns,
    horizontalMetrics: columnLayout.horizontalMetrics,
    geometry: viewportScroll.geometry,
    viewportHeight: viewportScroll.viewportHeight,
    physicalScrollTop: viewportScroll.physicalScrollTop,
    scrollLeft,
    rowWindow: viewportScroll.rowWindow,
    renderedRows,
    rowCount: effectiveRowCount,
    totalRecordCount,
    isCountLoaded,
    isResultFiltered,
    grouping,
    activeGroupColumn: grouping.displayedColumn,
    groupDateUnit: grouping.displayedDateUnit,
    addingGroupKeyId,
    canAddRowInGroup,
    createRowInGroup,
    gridFind,
    rowSelection,
    ...batch,
    isActiveCellMounted: selectionAndKeyboard.isActiveCellMounted,
    editController,
    copyController,
    pasteAndFill,
    structureOps,
    undoHistory,
    columnMenu,
    statistics,
    hiddenColumns: hiddenColumnsRef,
    sorts: sortsRef,
    selectionState: selectionAndKeyboard.selectionState,
    selectionBounds: selectionAndKeyboard.selectionBounds,
    resetSelection: selectionAndKeyboard.resetSelection,
    dismissCellSelection: selectionAndKeyboard.dismissCellSelection,
    onViewportScroll: viewportScroll.onViewportScroll,
    onViewportWheel: viewportScroll.onViewportWheel,
    onViewportKeydown: selectionAndKeyboard.onViewportKeydown,
    onViewportCopy,
    onViewportCut,
    onViewportPaste,
    onBodyDragOver,
    onBodyDragLeave,
    onBodyDrop,
    isCellImageDropTarget,
    imageUploadNotice,
    clearImageUploadNotice,
    onFillHandleMouseDown: pasteAndFill.onFillHandleMouseDown,
    getCellIssue: pasteAndFill.getCellIssue,
    fillPreviewBounds,
    isCellInFillPreview: pasteAndFill.isCellInFillPreview,
    isFillHandleCell,
    onViewportFocusIn: selectionAndKeyboard.onViewportFocusIn,
    onViewportFocusOut: selectionAndKeyboard.onViewportFocusOut,
    onBodyMouseDown: onBodyMouseDownWithDrag,
    consumePointerHandledRowHandle,
    onBodyDoubleClick: selectionAndKeyboard.onBodyDoubleClick,
    handleEditorCommit: selectionAndKeyboard.handleEditorCommit,
    commitDirectValueAndMove: selectionAndKeyboard.commitDirectValueAndMove,
    handleEditorCancel: selectionAndKeyboard.handleEditorCancel,
    creatingInlineOption,
    createInlineOption,
    creatingLinkedRow,
    createLinkedRowInSession,
    locateEditedCell,
    handleConflictUseMine: selectionAndKeyboard.handleConflictUseMine,
    handleConflictUseLatest: selectionAndKeyboard.handleConflictUseLatest,
    handleEditorBlurOutside: selectionAndKeyboard.handleEditorBlurOutside,
    isGridCellActive: selectionAndKeyboard.isGridCellActive,
    isGridCellSelected: selectionAndKeyboard.isGridCellSelected,
    ensureRowActiveForDetail,
    selectRowForMenu: selectionAndKeyboard.selectRowForMenu,
    exposed: {
      focusContent,
      focusActiveCell,
      getVisibleRowRange: viewportScroll.getVisibleRowRange,
      isVisibleRangeLoaded,
      getScrollMetrics: viewportScroll.getScrollMetrics,
      getHorizontalMetrics: () => columnLayout.horizontalMetrics.value,
      getMountedColumnCount: () =>
        columnLayout.columnSplit.value.frozenLeftColumns.length +
        columnLayout.virtualColumns.value.length +
        (columnLayout.columnSplit.value.addColumnWidth > 0 ? 1 : 0) +
        (columnLayout.columnSplit.value.taskColumnWidth > 0 ? 1 : 0),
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
      getPendingPasteAppend: () => pasteAndFill.pendingPasteAppend.value,
      pasteClipboardData: pasteAndFill.pasteClipboardData,
      confirmPasteAppend: pasteAndFill.confirmPasteAppend,
      cancelPasteAppend: pasteAndFill.cancelPasteAppend,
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
      openEditDialog: columnMenu.openEditDialog,
      undoLastColumnChange: undoHistory.undoLastColumnChange,
      getColumnDialog: () => columnMenu.activeDialog.value,
      getPendingColumnUndo: () => undoHistory.getPendingColumnUndo(),
      insertRowBelowIndex: structureOps.insertRowBelowIndex,
      insertRowBelowActive: structureOps.insertRowBelowActive,
      insertRowBelowActiveAndSelectFirstCell,
      focusRowById,
      focusCellById,
      duplicateRowAt: structureOps.duplicateRowAt,
      runRecordAction,
      deleteRowAt: structureOps.deleteRowAt,
      deleteSelectedRows: structureOps.deleteSelectedRows,
      getPendingRowRestore: () => structureOps.pendingRowRestore.value,
      restoreLastDeletedRows: async () => {
        if (undoHistory.deletePrompt.value?.kind !== 'rows') return 0;
        const res = await undoHistory.undo();
        return res.appliedCount;
      },
      reorderRowsByIndices: structureOps.reorderRowsByIndices,
      getCheckedRowSelection: () => rowSelection.state.value,
      getCheckedRowCount: () => rowSelection.selectedCount.value,
      getBatchSelectionState: () => ({
        count: rowSelection.selectedCount.value,
        canEdit: batch.canBatchEdit.value,
        canDelete: Boolean(options.table.value.source.operations?.deleteRow),
        busy: batch.batchActionBusy.value || rowSelection.busy.value,
      }),
      openBatchEditDialog: batch.openBatchEditDialog,
      clearCheckedRows: rowSelection.clearSelection,
      toggleSelectAllRows: rowSelection.toggleSelectAll,
      batchCopyCheckedRows: batch.batchCopyCheckedRows,
      batchDeleteCheckedRows: batch.batchDeleteCheckedRows,
      batchSetCheckedColumnValues: batch.batchSetCheckedColumnValues,
      getRequestCount: () =>
        displayGrouped.value
          ? grouping.getAggregatedStats().totalRequests
          : windowController.getStats().totalRequests,
      getCacheStats: () =>
        displayGrouped.value ? grouping.getAggregatedStats() : windowController.getStats(),
      getUndoState: () => undoHistory.toolbarState.value,
      undo: () => undoHistory.undo(),
      redo: () => undoHistory.redo(),
      recordExternalAddedRow: (rowId: string, version: number) => {
        undoHistory.recordStep({
          kind: 'addRows',
          rows: [{ rowId, baseVersion: 0, version }],
        });
      },
      getFindState: () => gridFind.state.value,
      getTotalRecordCount: () => totalRecordCount.value,
      getStatisticsRequestCount: () => statistics.requestCount.value,
      openFind: gridFind.openFind,
      setFindQuery: gridFind.setQuery,
      nextFindMatch: gridFind.nextMatch,
      prevFindMatch: gridFind.prevMatch,
      closeFind: gridFind.closeFind,
      toggleGroupCollapsed: grouping.toggleGroupCollapsed,
      getGroups: () => grouping.sections.value,
      getVisibleRowGroups: () => grouping.visibleRowGroups.value,
      scrollToFraction: viewportScroll.scrollToFraction,
      scrollToRow: selectionAndKeyboard.scrollToRow,
      scrollToHorizontalFraction: viewportScroll.scrollToHorizontalFraction,
      revealColumnById,
      stepRow: selectionAndKeyboard.stepRow,
      writeCellValue,
    },
  };
}
