import type { JsonValue } from '@app/schemas';
import { clamp } from '@linnya/foundation';
import { computed, shallowRef, watch, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type {
  BaseGridColumn,
  BaseGridDateGroupUnit,
  BaseGridRowHeight,
  BaseGridTableSource,
  GridRecordActionId,
} from '../definitions/gridTypes';
import {
  type GridClipboardWriter,
  type GridCopyLimits,
} from '../functions/gridClipboard';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import type {
  BaseRowQuery,
  BaseView,
  BaseViewOrder,
  BaseWindowRow,
} from '@plugin/base/shared';
import {
  isStructuredColumnType,
} from '../functions/cellValueParsing';
import {
  extractImageFilesFromDataTransfer,
} from '../functions/gridImageFiles';
import {
  buildGroupNewRowCells,
  locateAfterGroupCollapse,
  nearestGroupedDataIndex,
  type GridGroupSection,
} from '../functions/gridGrouping';
import type { computeArithmeticRowWindow } from '../functions/rowPositionMapping';
import type { ViewportDemand } from '../functions/rowWindowCache';
import { cloneUndoJsonValue } from '../functions/tableUndoStack';
import { useGridBatchActions } from './useGridBatchActions';
import { useGridColumnLayout } from './useGridColumnLayout';
import { useGridColumnMenu } from './useGridColumnMenu';
import { useGridCopyController } from './useGridCopyController';
import { useGridEditController } from './useGridEditController';
import { useGridFind } from './useGridFind';
import { useGridGrouping } from './useGridGrouping';
import { useGridImageDrop } from './useGridImageDrop';
import { useGridPasteAndFill } from './useGridPasteAndFill';
import { useGridRowSelection } from './useGridRowSelection';
import { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import { useGridStatistics } from './useGridStatistics';
import { useGridStructureOps, type ColumnWidthPreview } from './useGridStructureOps';
import { useGridViewportScroll } from './useGridViewportScroll';
import { useGridInlineCreation } from './useGridInlineCreation';
import { useRowWindowController } from './useRowWindowController';
import { useOptimisticRowMove } from './useOptimisticRowMove';
import { useTableUndoHistory } from './useTableUndoHistory';

type GridRowSlot = ReturnType<typeof computeArithmeticRowWindow>['items'][number];

export type GridRenderedRowItem =
  | {
      readonly kind: 'group-header';
      readonly slot: GridRowSlot;
      readonly section: GridGroupSection;
    }
  | {
      readonly kind: 'data';
      readonly slot: GridRowSlot;
      readonly rowNumber: number;
      readonly record: BaseWindowRow | undefined;
    };

export interface GridRuntimeOptions {
  readonly table: Ref<BaseGridTableSource>;
  readonly columns: Ref<readonly BaseGridColumn[] | undefined>;
  readonly showAddColumn?: Ref<boolean>;
  readonly hiddenColumns?: Ref<readonly BaseGridColumn[] | undefined>;
  readonly frozenColumnCount?: Ref<number | undefined>;
  readonly groupColumnId?: Ref<string | undefined>;
  readonly groupDateUnit?: Ref<BaseGridDateGroupUnit | undefined>;
  readonly collapsedGroupKeys?: Ref<readonly string[] | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly rowHeight: Ref<BaseGridRowHeight>;
  readonly bottomInset?: Ref<number>;
  readonly prefetchEnabled: Ref<boolean>;
  readonly clipboardWriter?: Ref<GridClipboardWriter | undefined>;
  readonly copyLimits?: GridCopyLimits;
  readonly pasteLimits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
  readonly onCellWriteConfirmed?: (rowId: string, columnId: string, version: number) => void;
  readonly onOpenCell?: (rowId: string, columnId: string) => void;
  readonly onOpenRowDetail?: (rowId: string) => void;
  readonly onUpdateOrder?: (order: BaseViewOrder) => void;
  readonly onUpdateGroup?: (group: BaseView['group']) => void;
  readonly onUpdateCollapsedGroupKeys?: (keys: readonly string[]) => void;
  readonly onUpdateFrozenColumnCount?: (count: number) => void;
  readonly onFilterByColumn?: (columnId: string) => void;
  readonly onInsertColumn?: (request: {
    readonly column: BaseGridColumn;
    readonly side: 'left' | 'right';
    readonly anchorEl: HTMLElement;
  }) => void;
  readonly onOpenRowMenuFromHandle?: (
    rowIndex: number,
    record: BaseWindowRow | undefined,
    anchorEl: HTMLElement | null
  ) => void;
}

/**
 * 网格运行时薄装配层：按职责组合列布局、窗口缓存、视口滚动、选区键盘与就地编辑。
 */
export function useGridRuntime(options: GridRuntimeOptions) {
  const viewportRef = shallowRef<HTMLDivElement | null>(null);
  const viewportWidth = shallowRef(0);
  const scrollLeft = shallowRef(0);
  const columnWidthPreviewRef = shallowRef<ColumnWidthPreview | null>(null);
  // 行号固定格宽随最大行号位数变化；记录总数要等行窗口与分组建好后才算得出，这里先占位，下方同步写入。
  const maxRowNumber = shallowRef(0);

  const sourceRef = computed(() => options.table.value.source);
  const containerIdRef = computed(() => options.table.value.containerId);
  const filterRef = computed(() => options.table.value.filter);
  const sortsRef = computed(() => options.table.value.sorts ?? []);
  const groupColumnIdRef = computed(
    () => options.groupColumnId?.value ?? options.table.value.groupColumnId
  );
  const groupDateUnitRef = computed(
    () => options.groupDateUnit?.value ?? options.table.value.groupDateUnit
  );
  const queryIdentity = computed(() => options.table.value.rowQueryKey ?? sourceRef.value);
  const windowRevision = computed(() => options.table.value.windowRevision);
  const wantsGrouping = computed(() => Boolean(groupColumnIdRef.value && sourceRef.value.groups));
  const displayedGroupMode = shallowRef(false);
  const displayGrouped = computed(() => displayedGroupMode.value);
  const viewIdRef = computed(
    () => options.table.value.viewId ?? options.table.value.source.layoutTarget?.viewId ?? null
  );
  const collapsedGroupKeysRef = computed(() => options.collapsedGroupKeys?.value);

  const columnLayout = useGridColumnLayout({
    table: options.table,
    columns: options.columns,
    showAddColumn: options.showAddColumn,
    frozenColumnCount: options.frozenColumnCount,
    maxRowNumber,
    editorRegistry: options.editorRegistry,
    viewportRef,
    viewportWidth,
    scrollLeft,
    columnWidthPreview: columnWidthPreviewRef,
  });

  const activeGroupColumn = computed(() => {
    const id = groupColumnIdRef.value;
    if (!id) return undefined;
    return (
      columnLayout.resolvedColumns.value.find(c => c.id === id) ??
      options.hiddenColumns?.value?.find(c => c.id === id)
    );
  });

  const flatQuery = computed<BaseRowQuery>(() => ({
    containerId: containerIdRef.value,
    filter: filterRef.value,
    sorts: sortsRef.value,
  }));
  const optimisticMove = useOptimisticRowMove({
    sectionStart: keyId => grouping.sections.value.find(section =>
      section.keyId === keyId && !section.collapsed
    )?.firstDataFlatIndex,
    moveSelection: moveIndex => selectionAndKeyboard.moveSelectionRows(moveIndex),
  });
  const windowController = useRowWindowController({
    source: sourceRef,
    query: flatQuery,
    identity: queryIdentity,
    windowRevision,
    enabled: computed(() => !wantsGrouping.value),
    prefetchEnabled: options.prefetchEnabled,
    viewportFor,
    prepareSelection: window => selectionAndKeyboard.prepareWindowSelection(window),
    deferRefresh: optimisticMove.deferRefresh,
    onPublish() {
      optimisticMove.acceptWindow();
      if (displayGrouped.value) grouping.release();
      displayedGroupMode.value = false;
      requestCurrentWindow();
    },
  });

  const grouping = useGridGrouping({
    source: sourceRef,
    containerId: containerIdRef,
    viewId: viewIdRef,
    filter: filterRef,
    sorts: sortsRef,
    groupColumnId: groupColumnIdRef,
    groupColumn: activeGroupColumn,
    groupDateUnit: groupDateUnitRef,
    collapsedGroupKeys: collapsedGroupKeysRef,
    onCollapsedGroupKeysChange: options.onUpdateCollapsedGroupKeys,
    prefetchEnabled: options.prefetchEnabled,
    identity: queryIdentity,
    windowRevision,
    viewportFor,
    prepareSelection: window => selectionAndKeyboard.prepareWindowSelection(window),
    deferRefresh: optimisticMove.deferRefresh,
    onLocalLayoutChange(previous, next) {
      selectionAndKeyboard.adoptGroupCollapse(address => locateAfterGroupCollapse(previous, next, address.rowIndex));
    },
    onPublish() {
      optimisticMove.acceptWindow();
      displayedGroupMode.value = true;
      requestCurrentWindow();
    },
  });

  const effectiveRowCount = computed(() =>
    displayGrouped.value ? grouping.totalFlatRows.value : windowController.rowCount.value
  );

  const effectiveRevision = computed(() =>
    displayGrouped.value ? grouping.revision.value : windowController.revision.value
  );

  function getRowAtFlatIndex(flatIndex: number): BaseWindowRow | undefined {
    return displayGrouped.value
      ? grouping.getDataRow(flatIndex, optimisticMove.sourceIndex)
      : windowController.getRow(optimisticMove.sourceIndex(flatIndex));
  }

  let notifyStatisticsDataChanged: (() => void) | null = null;
  // 后端已删除但宿主布局尚未重载时暂存列 ID，避免旧投影立即触发 readWindow 抛出缺列错误。
  const pendingRemovedColumnIds = new Set<string>();

  watch(columnLayout.allColumnIds, ids => {
    if (pendingRemovedColumnIds.size === 0) return;
    const activeIds = new Set(ids);
    for (const removedId of pendingRemovedColumnIds) {
      if (!activeIds.has(removedId)) {
        pendingRemovedColumnIds.delete(removedId);
      }
    }
  });

  function applyConfirmedWriteUnified(
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ): boolean {
    const applied = displayGrouped.value
      ? grouping.applyConfirmedCellWrite(rowId, columnId, value, version)
      : windowController.applyConfirmedCellWrite(rowId, columnId, value, version);
    options.onCellWriteConfirmed?.(rowId, columnId, version);
    notifyStatisticsDataChanged?.();
    return applied;
  }

  function refreshActiveRows(): void {
    if (wantsGrouping.value) {
      if (!pendingRemovedColumnIds.has(groupColumnIdRef.value ?? '')) {
        void grouping.reloadGroups();
      }
    } else {
      void windowController.refresh();
    }
    requestCurrentWindow();
    notifyStatisticsDataChanged?.();
  }

  const groupHeaderIndices = computed<readonly number[]>(() =>
    displayGrouped.value ? grouping.sections.value.map(section => section.headerFlatIndex) : []
  );

  const viewportScroll = useGridViewportScroll({
    viewportRef,
    viewportWidth,
    scrollLeft,
    rowCount: effectiveRowCount,
    rowHeight: options.rowHeight,
    bottomInset: options.bottomInset,
    groupHeaderIndices,
    resolvedColumns: columnLayout.resolvedColumns,
    columnSplit: columnLayout.columnSplit,
    horizontalMetrics: columnLayout.horizontalMetrics,
    onViewportResized: columnLayout.measureColumns,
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
    onAfterApply: ({ structural, restoredDelete, removedColumnId, restoredColumnId }) => {
      if (removedColumnId) {
        pendingRemovedColumnIds.add(removedColumnId);
      }
      if (restoredColumnId) {
        pendingRemovedColumnIds.delete(restoredColumnId);
      }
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
    },
  });

  const editController = useGridEditController({
    source: sourceRef,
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
    resolveRowIdAt: rowIndex => getRowAtFlatIndex(rowIndex)?.rowId ?? null,
    onOpenCell: options.onOpenCell,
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

  const copyController = useGridCopyController({
    source: sourceRef,
    containerId: containerIdRef,
    filter: filterRef,
    sorts: sortsRef,
    resolvedColumns: columnLayout.resolvedColumns,
    editorRegistry: options.editorRegistry,
    selectionBounds: selectionAndKeyboard.selectionBounds,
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

  async function focusRowById(
    rowId: string,
    opts?: { readonly selectFirstCell?: boolean; readonly columnIndex?: number; readonly visibleOnly?: boolean }
  ): Promise<boolean> {
    const columnIndex = opts?.columnIndex ?? (opts?.selectFirstCell ? 0 : undefined);
    const baseQuery: BaseRowQuery = {
      containerId: containerIdRef.value,
      ...(filterRef.value ? { filter: filterRef.value } : {}),
      sorts: sortsRef.value,
    };
    if (displayGrouped.value && groupColumnIdRef.value) {
      await grouping.reloadGroups();
      const located = await grouping.locateRow(rowId, !opts?.visibleOnly);
      if (!located) return false;
      if (located.section.collapsed) grouping.expandGroup(located.section.keyId);
      const targetSection = grouping.sections.value.find(section => section.keyId === located.section.keyId);
      if (!targetSection || targetSection.collapsed) return false;
      const targetFlat = targetSection.firstDataFlatIndex + located.indexInGroup;
      if (columnIndex !== undefined) {
        selectionAndKeyboard.selectCellAt(targetFlat, columnIndex, rowId);
      } else {
        selectionAndKeyboard.scrollToRow(targetFlat, rowId);
      }
      requestCurrentWindow();
      return true;
    }

    await windowController.waitForRefresh();
    const located = await sourceRef.value.locate(baseQuery, rowId);
    if (located === null) return false;
    // 并发 SSE 重置可能打断首次计数，若定位到的行号超出当前计数再补读一次计数，避免被旧行数钳制。
    if (located >= windowController.rowCount.value) {
      await windowController.refresh();
    }
    if (columnIndex !== undefined) {
      selectionAndKeyboard.selectCellAt(located, columnIndex, rowId);
    } else {
      selectionAndKeyboard.scrollToRow(located, rowId);
    }
    requestCurrentWindow();
    return true;
  }

  async function focusCellById(rowId: string, columnId?: string) {
    if (editController.session.value && !(await editController.commitEdit())) return 'blocked';
    const columnIndex = columnId === undefined ? 0 : columnLayout.columnIndexById.value.get(columnId);
    if (columnIndex === undefined) return 'unavailable';
    return await focusRowById(rowId, { columnIndex, visibleOnly: true }) ? 'focused' : 'unavailable';
  }

  const structureOps = useGridStructureOps({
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
    focusRowById: async rowId => {
      await focusRowById(rowId);
    },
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
    groupSections: grouping.sections,
    totalFlatRowCount: effectiveRowCount,
    allColumnIds: columnLayout.allColumnIds,
    getCachedRowAtFlatIndex: getRowAtFlatIndex,
    translate: options.translate,
  });

  const batch = useGridBatchActions({
    sourceRef, containerIdRef, displayGrouped, viewportRef, rowSelection, columnLayout, copyController,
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
  });

  const statistics = useGridStatistics({
    source: sourceRef,
    containerId: containerIdRef,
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

  function isEditingDomInput(): boolean {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    return Boolean(
      editController.session.value &&
        (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
    );
  }

  async function insertRowBelowActiveAndSelectFirstCell(): Promise<string | null> {
    if (!sourceRef.value.operations?.addRow) return null;
    const newRowId = await structureOps.insertRowBelowActive();
    if (!newRowId) return null;
    const active = selectionAndKeyboard.selectionState.value.active;
    if (active && active.rowId === newRowId) {
      selectionAndKeyboard.selectCellAt(active.rowIndex, 0, newRowId);
    } else {
      await focusRowById(newRowId, { selectFirstCell: true });
    }
    return newRowId;
  }

  /**
   * 对一条记录执行行菜单里的同一组动作（复制、在下方新建、移入回收站），供记录详情的“更多”菜单调用。
   * 按稳定行 ID 与版本执行，不看网格当前选区：详情里只针对正在看的这一条。返回新建或复制出的行 ID。
   */
  async function runRecordAction(
    record: { readonly rowId: string; readonly version: number },
    action: GridRecordActionId
  ): Promise<string | null> {
    if (action === 'duplicate') return structureOps.duplicateRecord(record);
    if (action === 'insertBelow') return structureOps.insertRowAfter(record.rowId);
    await structureOps.deleteRecords([record]);
    return null;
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

  const {
    imageUploadNotice, clearImageUploadNotice, uploadImagesToCell,
    onBodyDragOver, onBodyDragLeave, onBodyDrop, isCellImageDropTarget,
  } = useGridImageDrop({
    table: options.table,
    translate: options.translate,
    columnById: columnLayout.columnById,
    getRow: getRowAtFlatIndex,
    writeCell: writeCellValue,
  });

  function onViewportPaste(event: ClipboardEvent): void {
    if (isEditingDomInput()) return;
    const active = selectionAndKeyboard.selectionState.value.active;
    if (active) {
      const activeCol = columnLayout.columnById.value.get(active.columnId);
      if (activeCol && activeCol.type === 'image' && !activeCol.readonly) {
        const imageFiles = extractImageFilesFromDataTransfer(event.clipboardData);
        if (imageFiles.length > 0) {
          event.preventDefault();
          void uploadImagesToCell(active.rowIndex, activeCol, imageFiles);
          return;
        }
      }
    }
    pasteAndFill.handleNativePasteEvent(event);
  }

  const fillPreviewBounds = computed(() => pasteAndFill.fillPreview.value?.targetBounds ?? null);

  function isFillHandleCell(rowIndex: number, columnIndex: number): boolean {
    if (editController.session.value) return false;
    const bounds = selectionAndKeyboard.selectionBounds.value;
    if (!bounds) return false;
    return bounds.endRow === rowIndex && bounds.endCol === columnIndex;
  }

  const renderedRows = computed<readonly GridRenderedRowItem[]>(() => {
    void effectiveRevision.value;
    if (displayGrouped.value) {
      const out: GridRenderedRowItem[] = [];
      for (const slot of viewportScroll.rowWindow.value.items) {
        const resolved = grouping.resolveFlatRow(slot.index, optimisticMove.sourceIndex);
        if (!resolved) continue;
        if (resolved.kind === 'group-header') {
          out.push({ kind: 'group-header', slot, section: resolved.section });
        } else {
          out.push({
            kind: 'data',
            slot,
            rowNumber: resolved.section.dataStartIndex + resolved.rowIndexInGroup + 1,
            record: resolved.record,
          });
        }
      }
      return out;
    }
    return viewportScroll.rowWindow.value.items.map(slot => ({
      kind: 'data' as const,
      slot,
      rowNumber: slot.index + 1,
      record: getRowAtFlatIndex(slot.index),
    }));
  });

  function windowColumns(): readonly string[] {
    const ids = columnLayout.projectedColumnIds.value;
    return pendingRemovedColumnIds.size ? ids.filter(id => !pendingRemovedColumnIds.has(id)) : ids;
  }

  function viewportFor(totalRows: number, sections?: readonly GridGroupSection[]): ViewportDemand {
    const { visibleFirst, visibleLast, renderFirst, renderLast } = viewportScroll.windowFor(
      totalRows, sections?.map(section => section.headerFlatIndex)
    );
    return { totalRows, visibleFirst, visibleLast, renderFirst, renderLast, columnIds: windowColumns() };
  }

  function requestCurrentWindow(): void {
    const { visibleFirst, visibleLast, renderFirst, renderLast } = viewportScroll.rowWindow.value;
    const payload = {
      totalRows: effectiveRowCount.value, visibleFirst, visibleLast, renderFirst, renderLast,
      columnIds: windowColumns(),
    };
    if (displayGrouped.value) grouping.syncViewport(payload);
    else windowController.syncViewport(payload);
  }

  watch(
    [
      () => viewportScroll.rowWindow.value.visibleFirst,
      () => viewportScroll.rowWindow.value.visibleLast,
      () => viewportScroll.rowWindow.value.renderFirst,
      () => viewportScroll.rowWindow.value.renderLast,
      columnLayout.projectedColumnSignature,
      effectiveRowCount,
      displayGrouped,
      grouping.sections,
    ],
    requestCurrentWindow,
    { immediate: true }
  );

  watch([containerIdRef, viewIdRef], ([nextContainerId], [prevContainerId]) => {
    copyController.cancelCopy();
    pasteAndFill.clearIssues();
    structureOps.clearNotice();
    if (nextContainerId !== prevContainerId) {
      pendingRemovedColumnIds.clear();
      columnMenu.resetAll();
    } else {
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
    const beforeValue = cloneUndoJsonValue(row.cells[columnId]);
    const receipt = await sourceRef.value.writeCell({
      containerId: containerIdRef.value,
      rowId: row.rowId,
      columnId,
      expectedVersion: row.version,
      value,
    });
    if (!receipt.ok) return false;
    applyConfirmedWriteUnified(row.rowId, columnId, value, receipt.result.version);
    undoHistory.recordStep({
      kind: 'cellWrites',
      cells: [
        {
          rowId: row.rowId,
          columnId,
          beforeValue,
          afterValue: cloneUndoJsonValue(value),
          baseVersion: row.version,
          version: receipt.result.version,
        },
      ],
    });
    return true;
  }

  function isVisibleRangeLoaded(): boolean {
    const { visibleFirst, visibleLast } = viewportScroll.rowWindow.value;
    return displayGrouped.value
      ? grouping.isRangeLoaded(visibleFirst, visibleLast, columnLayout.visibleColumnIds.value)
      : windowController.isRangeLoaded(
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

  const totalRecordCount = computed(() =>
    displayGrouped.value
      ? grouping.sections.value.reduce((acc, section) => acc + section.count, 0)
      : windowController.rowCount.value
  );
  watch(
    totalRecordCount,
    count => {
      maxRowNumber.value = count;
    },
    { immediate: true }
  );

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

  const addingGroupKeyId = shallowRef<string | null>(null);

  function canAddRowInGroup(section: GridGroupSection): boolean {
    if (!sourceRef.value.operations?.addRow) return false;
    return buildGroupNewRowCells(grouping.displayedColumn.value, section.key, grouping.displayedDateUnit.value) !== null;
  }

  async function createRowInGroup(section: GridGroupSection): Promise<boolean> {
    const addRowFn = sourceRef.value.operations?.addRow;
    const cells = buildGroupNewRowCells(
      grouping.displayedColumn.value,
      section.key,
      grouping.displayedDateUnit.value
    );
    if (!addRowFn || !cells || addingGroupKeyId.value !== null) return false;

    let afterRowId: string | null = null;
    if (!section.collapsed && section.visibleDataCount > 0) {
      const lastFlat = section.firstDataFlatIndex + section.visibleDataCount - 1;
      afterRowId = grouping.getDataRow(lastFlat)?.rowId ?? null;
    }

    addingGroupKeyId.value = section.keyId;
    try {
      const receipt = await addRowFn({
        containerId: containerIdRef.value,
        afterRowId,
        cells,
      });
      if (!receipt.ok) {
        columnMenu.showNotice(receipt.message, true);
        return false;
      }
      undoHistory.recordStep({
        kind: 'addRows',
        rows: [{ rowId: receipt.result.rowId, baseVersion: 0, version: receipt.result.version }],
      });
      grouping.expandGroup(section.keyId);
      await grouping.reloadGroups();
      const colId = groupColumnIdRef.value;
      const baseQuery: BaseRowQuery = {
        containerId: containerIdRef.value,
        ...(filterRef.value ? { filter: filterRef.value } : {}),
        sorts: sortsRef.value,
      };
      if (colId) {
        for (const sec of grouping.sections.value) {
          let foundInSection: number | null = null;
          if (sec.subBuckets && sec.subBuckets.length > 0) {
            for (const sub of sec.subBuckets) {
              const idx = await sourceRef.value.locate(
                { ...baseQuery, group: { columnId: colId, key: sub.key } },
                receipt.result.rowId
              );
              if (idx !== null) {
                foundInSection = sub.startInSection + idx;
                break;
              }
            }
          } else {
            foundInSection = await sourceRef.value.locate(
              { ...baseQuery, group: { columnId: colId, key: sec.key } },
              receipt.result.rowId
            );
          }
          if (foundInSection !== null) {
            if (sec.collapsed) grouping.expandGroup(sec.keyId);
            const liveSec = grouping.sections.value.find(s => s.keyId === sec.keyId);
            if (liveSec) {
              selectionAndKeyboard.scrollToRow(
                liveSec.headerFlatIndex + 1 + foundInSection,
                receipt.result.rowId
              );
              requestCurrentWindow();
            }
            break;
          }
        }
      }
      return true;
    } finally {
      addingGroupKeyId.value = null;
    }
  }

  const isCountLoaded = computed(() =>
    displayGrouped.value || windowController.countLoaded.value
  );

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
        const res = await undoHistory.undoDeletePrompt();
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
