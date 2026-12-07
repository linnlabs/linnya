import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseViewLayoutTarget,
  BaseWindowRow,
} from '@plugin/base/shared';
import { onBeforeUnmount, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import type { GridCellAddress, GridNormalizedBounds } from '../functions/gridSelection';
import {
  DEFAULT_MAX_ROW_STRUCTURE_BATCH,
  checkManualRowReorderAllowed,
  clampColumnWidth,
  estimateAutoFitColumnWidth,
  planColumnHide,
  planColumnReorder,
  planRowDragReorder,
  type GridDropPlacement,
} from '../functions/gridStructureOps';

const STRUCTURE_FETCH_CHUNK_ROWS = 200;

export interface ColumnWidthPreview {
  readonly columnId: string;
  readonly width: number;
}

export interface ColumnDragState {
  readonly draggedColumnId: string;
  readonly targetColumnId: string | null;
  readonly placement: GridDropPlacement;
}

export interface RowDragState {
  readonly draggedRowIndex: number;
  readonly targetRowIndex: number | null;
  readonly placement: GridDropPlacement;
}

export interface GridStructureOpsOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly rowCount: Ref<number>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly allColumnIds: ComputedRef<readonly string[]>;
  readonly hiddenColumns?: ComputedRef<readonly BaseGridColumn[]>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly selectionBounds: ComputedRef<GridNormalizedBounds | null>;
  readonly activeCell: ComputedRef<GridCellAddress | null>;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly getLoadedRowRange: () => { readonly first: number; readonly last: number };
  readonly refreshWindow: () => void;
  readonly focusRowById: (rowId: string) => Promise<void>;
  readonly translate?: Ref<GridTranslateFn>;
}

/**
 * 编排网格内列操作（调宽/自适应、拖序、隐藏与恢复隐藏列）与行操作（下方新增、删除选中行、手动拖序），
 * 全部通过共享合同 `source.operations` 落库。
 */
export function useGridStructureOps(options: GridStructureOpsOptions) {
  const getTranslate = (): GridTranslateFn =>
    options.translate?.value ?? defaultGridMessageTranslate;
  const noticeMessage = shallowRef<string | null>(null);
  const columnWidthPreview = shallowRef<ColumnWidthPreview | null>(null);
  const columnDrag = shallowRef<ColumnDragState | null>(null);
  const rowDrag = shallowRef<RowDragState | null>(null);

  // 本地跟踪最近一次已确认的视图布局修订，确保连续改列宽/换序时即使宿主尚未回推新布局也不冲突。
  let confirmedLayoutTarget: BaseViewLayoutTarget | null = options.source.value.layoutTarget ?? null;

  watch(options.source, nextSource => {
    confirmedLayoutTarget = nextSource.layoutTarget ?? null;
  });

  function currentLayoutTarget(): BaseViewLayoutTarget {
    return confirmedLayoutTarget ?? options.source.value.layoutTarget ?? {
      viewId: null,
      expectedLayoutRevision: 0,
    };
  }

  function updateLayoutRevision(revision: number, viewId?: string): void {
    const prev = currentLayoutTarget();
    confirmedLayoutTarget = {
      viewId: viewId !== undefined ? viewId : prev.viewId,
      expectedLayoutRevision: revision,
    };
  }

  let resizeState: {
    readonly columnId: string;
    readonly startX: number;
    readonly startWidth: number;
  } | null = null;

  function clearNotice(): void {
    noticeMessage.value = null;
  }

  async function resolveRowSnapshotsForRange(
    startRow: number,
    endRow: number
  ): Promise<readonly { readonly rowId: string; readonly version: number }[] | null> {
    const count = endRow - startRow + 1;
    if (count <= 0) return [];
    const firstColId = options.allColumnIds.value[0];
    if (!firstColId) return null;

    const query: BaseRowQuery = {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };

    const snapshots: Array<{ readonly rowId: string; readonly version: number }> = [];
    for (let cursor = startRow; cursor <= endRow; cursor += STRUCTURE_FETCH_CHUNK_ROWS) {
      const chunkEnd = Math.min(endRow, cursor + STRUCTURE_FETCH_CHUNK_ROWS - 1);
      let allCached = true;
      for (let i = cursor; i <= chunkEnd; i += 1) {
        if (!options.getCachedRow(i)) {
          allCached = false;
          break;
        }
      }
      if (allCached) {
        for (let i = cursor; i <= chunkEnd; i += 1) {
          const cached = options.getCachedRow(i);
          if (cached) snapshots.push({ rowId: cached.rowId, version: cached.version });
        }
        continue;
      }

      const page = await options.source.value.readWindow({
        ...query,
        columnIds: [firstColId],
        window: { kind: 'range', start: cursor, limit: chunkEnd - cursor + 1 },
      });
      for (const row of page.rows) {
        snapshots.push({ rowId: row.rowId, version: row.version });
      }
    }
    return snapshots.length === count ? snapshots : null;
  }

  async function resolveSingleRowId(rowIndex: number | null): Promise<string | null> {
    if (rowIndex === null) return null;
    const cached = options.getCachedRow(rowIndex);
    if (cached) return cached.rowId;
    const fetched = await resolveRowSnapshotsForRange(rowIndex, rowIndex);
    return fetched?.[0]?.rowId ?? null;
  }

  async function persistVisibleColumns(
    visibleColumns: BaseView['visibleColumns'],
    unavailableKey:
      | 'base.grid.column.resizeUnavailable'
      | 'base.grid.column.reorderUnavailable'
      | 'base.grid.column.hideUnavailable'
  ): Promise<boolean> {
    const translate = getTranslate();
    const saveViewColumns = options.source.value.operations?.saveViewColumns;
    if (!saveViewColumns) {
      noticeMessage.value = formatGridMessage(translate, unavailableKey);
      return false;
    }
    const target = currentLayoutTarget();
    try {
      const receipt = await saveViewColumns({
        containerId: options.containerId.value,
        viewId: target.viewId,
        expectedLayoutRevision: target.expectedLayoutRevision,
        visibleColumns,
      });
      if (!receipt.ok) {
        noticeMessage.value = resolveGridText(translate, receipt.message);
        return false;
      }
      updateLayoutRevision(receipt.result.revision, receipt.result.viewId);
      noticeMessage.value = null;
      return true;
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, unavailableKey);
      return false;
    }
  }

  // ---------- 列宽拖动与双击自适应 ----------
  async function commitColumnWidth(columnId: string, rawWidth: number): Promise<boolean> {
    const width = clampColumnWidth(rawWidth);
    const nextVisible: BaseView['visibleColumns'] = options.resolvedColumns.value.map(col => ({
      columnId: col.id,
      width: col.id === columnId ? width : col.width,
    }));
    return persistVisibleColumns(nextVisible, 'base.grid.column.resizeUnavailable');
  }

  function onResizeMouseMove(event: MouseEvent): void {
    if (!resizeState) return;
    const nextWidth = clampColumnWidth(resizeState.startWidth + (event.clientX - resizeState.startX));
    columnWidthPreview.value = { columnId: resizeState.columnId, width: nextWidth };
  }

  function cleanupResizeListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onResizeMouseMove);
      window.removeEventListener('mouseup', onResizeMouseUp);
    }
  }

  function onResizeMouseUp(): void {
    cleanupResizeListeners();
    const preview = columnWidthPreview.value;
    const active = resizeState;
    resizeState = null;
    columnWidthPreview.value = null;
    if (preview && active && preview.width !== active.startWidth) {
      void commitColumnWidth(preview.columnId, preview.width);
    }
  }

  function onColumnResizeMouseDown(columnId: string, currentWidth: number, event: MouseEvent): void {
    if (event.button !== 0) return;
    resizeState = { columnId, startX: event.clientX, startWidth: currentWidth };
    columnWidthPreview.value = { columnId, width: clampColumnWidth(currentWidth) };
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onResizeMouseMove);
      window.addEventListener('mouseup', onResizeMouseUp);
    }
  }

  async function autoFitColumnWidth(columnId: string): Promise<boolean> {
    const column = options.resolvedColumns.value.find(col => col.id === columnId);
    if (!column) return false;
    const registration = resolveCellEditorRegistration(options.editorRegistry.value, column.type);
    const { first, last } = options.getLoadedRowRange();
    const samples: string[] = [];
    // 仅量当前已加载视口附近的行，避免大表触发额外取数。
    const scanStart = Math.max(0, first - 40);
    const scanEnd = Math.min(options.rowCount.value - 1, last + 40);
    for (let i = scanStart; i <= scanEnd; i += 1) {
      const row = options.getCachedRow(i);
      if (!row) continue;
      samples.push(
        registration.formatDisplay(row.cells[columnId], {
          column,
          presentationText: row.presentation?.[columnId]?.text,
          translate: getTranslate(),
        })
      );
    }
    const nextWidth = estimateAutoFitColumnWidth(column.label, samples);
    return commitColumnWidth(columnId, nextWidth);
  }

  // ---------- 列拖动换顺序 ----------
  async function reorderColumns(
    draggedColumnId: string,
    targetColumnId: string,
    placement: GridDropPlacement
  ): Promise<boolean> {
    const translate = getTranslate();
    const plan = planColumnReorder({
      columnIds: options.allColumnIds.value,
      draggedColumnId,
      targetColumnId,
      placement,
      translate,
    });
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    if (!plan.changed) return true;

    const widthById = new Map(options.resolvedColumns.value.map(col => [col.id, col.width]));
    const nextVisible: BaseView['visibleColumns'] = plan.orderedColumnIds.map(columnId => ({
      columnId,
      ...(widthById.has(columnId) ? { width: widthById.get(columnId) } : {}),
    }));
    return persistVisibleColumns(nextVisible, 'base.grid.column.reorderUnavailable');
  }

  function resolveHeaderDropTarget(
    event: MouseEvent
  ): { readonly columnId: string; readonly placement: GridDropPlacement } | null {
    const el =
      (event.target instanceof Element
        ? event.target.closest<HTMLElement>('.base-grid__header-cell[data-column-id]')
        : null) ??
      (typeof document !== 'undefined'
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('.base-grid__header-cell[data-column-id]') ?? null
        : null);
    if (!el || !el.dataset.columnId) return null;
    const rect = el.getBoundingClientRect();
    const isTitleCol = el.dataset.columnId === options.allColumnIds.value[0];
    const placement: GridDropPlacement = isTitleCol
      ? 'after'
      : event.clientX < rect.left + rect.width * 0.5
        ? 'before'
        : 'after';
    return { columnId: el.dataset.columnId, placement };
  }

  function onColumnDragMove(event: MouseEvent): void {
    const current = columnDrag.value;
    if (!current) return;
    const hit = resolveHeaderDropTarget(event);
    if (!hit) return;
    columnDrag.value = {
      draggedColumnId: current.draggedColumnId,
      targetColumnId: hit.columnId,
      placement: hit.placement,
    };
  }

  function cleanupColumnDragListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onColumnDragMove);
      window.removeEventListener('mouseup', onColumnDragUp);
    }
  }

  function onColumnDragUp(): void {
    cleanupColumnDragListeners();
    const active = columnDrag.value;
    columnDrag.value = null;
    if (active && active.targetColumnId && active.targetColumnId !== active.draggedColumnId) {
      void reorderColumns(active.draggedColumnId, active.targetColumnId, active.placement);
    }
  }

  function onColumnHeaderDragStart(columnId: string, event: MouseEvent): void {
    if (event.button !== 0) return;
    if (columnId === options.allColumnIds.value[0]) {
      noticeMessage.value = formatGridMessage(
        getTranslate(),
        'base.grid.column.titlePinnedReorder'
      );
      return;
    }
    columnDrag.value = {
      draggedColumnId: columnId,
      targetColumnId: null,
      placement: 'after',
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onColumnDragMove);
      window.addEventListener('mouseup', onColumnDragUp);
    }
  }

  // ---------- 隐藏列与恢复隐藏列 ----------
  async function hideColumn(columnId: string): Promise<boolean> {
    const translate = getTranslate();
    const plan = planColumnHide(options.allColumnIds.value, columnId, translate);
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    const widthById = new Map(options.resolvedColumns.value.map(col => [col.id, col.width]));
    const nextVisible: BaseView['visibleColumns'] = plan.remainingColumnIds.map(id => ({
      columnId: id,
      ...(widthById.has(id) ? { width: widthById.get(id) } : {}),
    }));
    return persistVisibleColumns(nextVisible, 'base.grid.column.hideUnavailable');
  }

  async function restoreHiddenColumn(columnId: string): Promise<boolean> {
    if (options.allColumnIds.value.includes(columnId)) return true;
    const hiddenMatch = options.hiddenColumns?.value.find(col => col.id === columnId);
    const nextVisible: BaseView['visibleColumns'] = [
      ...options.resolvedColumns.value.map(col => ({ columnId: col.id, width: col.width })),
      { columnId, ...(hiddenMatch ? { width: hiddenMatch.width } : {}) },
    ];
    return persistVisibleColumns(nextVisible, 'base.grid.column.hideUnavailable');
  }

  // ---------- 新增一行（在当前行下方）----------
  async function insertRowBelowActive(): Promise<string | null> {
    const translate = getTranslate();
    const addRow = options.source.value.operations?.addRow;
    if (!addRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.insertUnavailable');
      return null;
    }
    const active = options.activeCell.value;
    const afterRowId =
      active?.rowId ?? (active ? await resolveSingleRowId(active.rowIndex) : null);

    try {
      const receipt = await addRow({
        containerId: options.containerId.value,
        afterRowId,
      });
      if (!receipt.ok) {
        noticeMessage.value = resolveGridText(translate, receipt.message);
        return null;
      }
      noticeMessage.value = null;
      options.refreshWindow();
      const newRowId = receipt.result.rowId;
      await options.focusRowById(newRowId);
      return newRowId;
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.insertUnavailable');
      return null;
    }
  }

  // ---------- 删除选中的行 ----------
  async function deleteSelectedRows(): Promise<number> {
    const translate = getTranslate();
    const deleteRow = options.source.value.operations?.deleteRow;
    if (!deleteRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
      return 0;
    }
    const bounds = options.selectionBounds.value;
    if (!bounds || options.rowCount.value <= 0) return 0;

    if (bounds.rowCount > DEFAULT_MAX_ROW_STRUCTURE_BATCH) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteTooMany', {
        maxRows: DEFAULT_MAX_ROW_STRUCTURE_BATCH,
        count: bounds.rowCount,
      });
      return 0;
    }

    const targets = await resolveRowSnapshotsForRange(bounds.startRow, bounds.endRow);
    if (!targets || targets.length === 0) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.deleteResolveFailed');
      return 0;
    }

    let deletedCount = 0;
    try {
      // 共享端口仅提供单行 deleteRow，多选删除按顺序逐条提交，遇首错停止并刷新已删部分。
      for (const target of targets) {
        const receipt = await deleteRow({
          containerId: options.containerId.value,
          rowId: target.rowId,
          expectedVersion: target.version,
        });
        if (!receipt.ok) {
          noticeMessage.value = resolveGridText(translate, receipt.message);
          if (deletedCount > 0) options.refreshWindow();
          return deletedCount;
        }
        deletedCount += 1;
      }
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.deleteUnavailable');
      if (deletedCount > 0) options.refreshWindow();
      return deletedCount;
    }

    noticeMessage.value = null;
    options.refreshWindow();
    return deletedCount;
  }

  // ---------- 拖动改手动行顺序（排序时禁止并说明原因）----------
  async function reorderRowsByIndices(
    draggedRowIndex: number,
    targetRowIndex: number,
    placement: GridDropPlacement
  ): Promise<boolean> {
    const translate = getTranslate();
    const allowedCheck = checkManualRowReorderAllowed(options.sorts.value, translate);
    if (!allowedCheck.allowed) {
      noticeMessage.value = allowedCheck.reason;
      return false;
    }

    const bounds = options.selectionBounds.value;
    const plan = planRowDragReorder({
      draggedRowIndex,
      targetRowIndex,
      placement,
      selectionRowRange: bounds ? { startRow: bounds.startRow, endRow: bounds.endRow } : null,
      totalRows: options.rowCount.value,
      translate,
    });
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    if (!plan.changed) return true;

    const moveRow = options.source.value.operations?.moveRow;
    if (!moveRow) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.reorderUnavailable');
      return false;
    }

    const moveStart = plan.movingRowIndices[0];
    const moveEnd = plan.movingRowIndices[plan.movingRowIndices.length - 1];
    const [movingRows, initialAfterRowId] = await Promise.all([
      resolveRowSnapshotsForRange(moveStart, moveEnd),
      resolveSingleRowId(plan.afterRowIndex),
    ]);
    if (!movingRows || movingRows.length !== plan.movingRowIndices.length) {
      noticeMessage.value = formatGridMessage(translate, 'base.grid.row.reorderResolveFailed');
      return false;
    }

    let movedAny = false;
    let currentAfterId = initialAfterRowId;
    try {
      // 共享端口提供单行 moveRow；多行拖动按次序首尾相接移动以保持选区内部相对顺序。
      for (const target of movingRows) {
        const receipt = await moveRow({
          containerId: options.containerId.value,
          rowId: target.rowId,
          expectedVersion: target.version,
          afterRowId: currentAfterId,
        });
        if (!receipt.ok) {
          noticeMessage.value = resolveGridText(translate, receipt.message);
          if (movedAny) options.refreshWindow();
          return false;
        }
        movedAny = true;
        currentAfterId = target.rowId;
      }
    } catch (error) {
      noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, 'base.grid.row.reorderUnavailable');
      if (movedAny) options.refreshWindow();
      return false;
    }

    noticeMessage.value = null;
    options.refreshWindow();
    return true;
  }

  function resolveRowDropTarget(
    event: MouseEvent
  ): { readonly rowIndex: number; readonly placement: GridDropPlacement } | null {
    const rowEl =
      (event.target instanceof Element
        ? event.target.closest<HTMLElement>('.base-grid__row[data-row-index]')
        : null) ??
      (typeof document !== 'undefined'
        ? document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('.base-grid__row[data-row-index]') ?? null
        : null);
    if (!rowEl || rowEl.dataset.rowIndex === undefined) return null;
    const rowIndex = Number(rowEl.dataset.rowIndex);
    if (!Number.isSafeInteger(rowIndex)) return null;
    const rect = rowEl.getBoundingClientRect();
    const placement: GridDropPlacement =
      event.clientY < rect.top + rect.height * 0.5 ? 'before' : 'after';
    return { rowIndex, placement };
  }

  function onRowDragMove(event: MouseEvent): void {
    const current = rowDrag.value;
    if (!current) return;
    const hit = resolveRowDropTarget(event);
    if (!hit) return;
    rowDrag.value = {
      draggedRowIndex: current.draggedRowIndex,
      targetRowIndex: hit.rowIndex,
      placement: hit.placement,
    };
  }

  function cleanupRowDragListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', onRowDragMove);
      window.removeEventListener('mouseup', onRowDragUp);
    }
  }

  function onRowDragUp(): void {
    cleanupRowDragListeners();
    const active = rowDrag.value;
    rowDrag.value = null;
    if (active && active.targetRowIndex !== null) {
      void reorderRowsByIndices(active.draggedRowIndex, active.targetRowIndex, active.placement);
    }
  }

  function onRowDragHandleMouseDown(rowIndex: number, event: MouseEvent): void {
    if (event.button !== 0) return;
    const allowedCheck = checkManualRowReorderAllowed(options.sorts.value, getTranslate());
    if (!allowedCheck.allowed) {
      noticeMessage.value = allowedCheck.reason;
      return;
    }
    rowDrag.value = {
      draggedRowIndex: rowIndex,
      targetRowIndex: rowIndex,
      placement: 'after',
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onRowDragMove);
      window.addEventListener('mouseup', onRowDragUp);
    }
  }

  onBeforeUnmount(() => {
    cleanupResizeListeners();
    cleanupColumnDragListeners();
    cleanupRowDragListeners();
    resizeState = null;
    columnWidthPreview.value = null;
    columnDrag.value = null;
    rowDrag.value = null;
  });

  return {
    noticeMessage,
    columnWidthPreview,
    columnDrag,
    rowDrag,
    clearNotice,
    currentLayoutTarget,
    updateLayoutRevision,
    commitColumnWidth,
    autoFitColumnWidth,
    onColumnResizeMouseDown,
    reorderColumns,
    onColumnHeaderDragStart,
    hideColumn,
    restoreHiddenColumn,
    insertRowBelowActive,
    deleteSelectedRows,
    reorderRowsByIndices,
    onRowDragHandleMouseDown,
  };
}
