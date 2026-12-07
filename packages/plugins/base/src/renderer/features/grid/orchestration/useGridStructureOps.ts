import type {
  BaseRowQuery,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
  BaseWindowRow,
} from '@plugin/base/shared';
import { onBeforeUnmount, shallowRef, type ComputedRef, type Ref } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { BaseGridMutationPort } from '../definitions/gridMutationPort';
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
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly mutationPort: Ref<BaseGridMutationPort | undefined>;
  readonly selectionBounds: ComputedRef<GridNormalizedBounds | null>;
  readonly activeCell: ComputedRef<GridCellAddress | null>;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly getLoadedRowRange: () => { readonly first: number; readonly last: number };
  readonly refreshWindow: () => void;
  readonly focusRowById: (rowId: string) => Promise<void>;
}

/**
 * 编排网格内列操作（调宽/自适应、拖序、隐藏）与行操作（当前行下方新增、删除选中行、手动拖序），
 * 所有持久化变更统一交由 `BaseGridMutationPort` 窄入口落库。
 */
export function useGridStructureOps(options: GridStructureOpsOptions) {
  const noticeMessage = shallowRef<string | null>(null);
  const columnWidthPreview = shallowRef<ColumnWidthPreview | null>(null);
  const columnDrag = shallowRef<ColumnDragState | null>(null);
  const rowDrag = shallowRef<RowDragState | null>(null);

  let resizeState: {
    readonly columnId: string;
    readonly startX: number;
    readonly startWidth: number;
  } | null = null;

  function clearNotice(): void {
    noticeMessage.value = null;
  }

  async function resolveRowIdsForRange(
    startRow: number,
    endRow: number
  ): Promise<readonly string[] | null> {
    const count = endRow - startRow + 1;
    if (count <= 0) return [];
    const firstColId = options.allColumnIds.value[0];
    if (!firstColId) return null;

    const query: BaseRowQuery = {
      containerId: options.containerId.value,
      ...(options.filter.value ? { filter: options.filter.value } : {}),
      sorts: options.sorts.value,
    };

    const rowIds: string[] = [];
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
          if (cached) rowIds.push(cached.rowId);
        }
        continue;
      }

      const page = await options.source.value.readWindow({
        ...query,
        columnIds: [firstColId],
        window: { kind: 'range', start: cursor, limit: chunkEnd - cursor + 1 },
      });
      for (const row of page.rows) {
        rowIds.push(row.rowId);
      }
    }
    return rowIds.length === count ? rowIds : null;
  }

  async function resolveSingleRowId(rowIndex: number | null): Promise<string | null> {
    if (rowIndex === null) return null;
    const cached = options.getCachedRow(rowIndex);
    if (cached) return cached.rowId;
    const fetched = await resolveRowIdsForRange(rowIndex, rowIndex);
    return fetched?.[0] ?? null;
  }

  // ---------- 列宽拖动与双击自适应 ----------
  async function commitColumnWidth(columnId: string, rawWidth: number): Promise<boolean> {
    const port = options.mutationPort.value;
    if (!port?.resizeColumn) {
      noticeMessage.value = '当前视图未接入列宽保存能力。';
      return false;
    }
    const width = clampColumnWidth(rawWidth);
    const result = await port.resizeColumn({
      containerId: options.containerId.value,
      columnId,
      width,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
      return false;
    }
    noticeMessage.value = null;
    return true;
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
      samples.push(registration.formatDisplay(row.cells[columnId]));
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
    const plan = planColumnReorder({
      columnIds: options.allColumnIds.value,
      draggedColumnId,
      targetColumnId,
      placement,
    });
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    if (!plan.changed) return true;

    const port = options.mutationPort.value;
    if (!port?.reorderColumns) {
      noticeMessage.value = '当前视图未接入列顺序保存能力。';
      return false;
    }
    const result = await port.reorderColumns({
      containerId: options.containerId.value,
      orderedColumnIds: plan.orderedColumnIds,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
      return false;
    }
    noticeMessage.value = null;
    return true;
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
      noticeMessage.value = '标题列固定在首列，不能调整顺序。';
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

  // ---------- 隐藏列 ----------
  async function hideColumn(columnId: string): Promise<boolean> {
    const plan = planColumnHide(options.allColumnIds.value, columnId);
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    const port = options.mutationPort.value;
    if (!port?.hideColumn) {
      noticeMessage.value = '当前视图未接入隐藏列保存能力。';
      return false;
    }
    const result = await port.hideColumn({
      containerId: options.containerId.value,
      columnId,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
      return false;
    }
    noticeMessage.value = null;
    return true;
  }

  // ---------- 新增一行（在当前行下方）----------
  async function insertRowBelowActive(): Promise<string | null> {
    const port = options.mutationPort.value;
    if (!port?.insertRowBelow) {
      noticeMessage.value = '当前视图未接入新增行能力。';
      return null;
    }
    const active = options.activeCell.value;
    const afterRowId =
      active?.rowId ?? (active ? await resolveSingleRowId(active.rowIndex) : null);

    const result = await port.insertRowBelow({
      containerId: options.containerId.value,
      afterRowId,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
      return null;
    }
    noticeMessage.value = null;
    options.refreshWindow();
    const newRowId = result.data?.rowId ?? null;
    if (newRowId) {
      await options.focusRowById(newRowId);
    }
    return newRowId;
  }

  // ---------- 删除选中的行 ----------
  async function deleteSelectedRows(): Promise<number> {
    const port = options.mutationPort.value;
    if (!port?.deleteRows) {
      noticeMessage.value = '当前视图未接入删除行能力。';
      return 0;
    }
    const bounds = options.selectionBounds.value;
    if (!bounds || options.rowCount.value <= 0) return 0;

    if (bounds.rowCount > DEFAULT_MAX_ROW_STRUCTURE_BATCH) {
      noticeMessage.value = `单次最多删除 ${DEFAULT_MAX_ROW_STRUCTURE_BATCH} 行，当前选中 ${bounds.rowCount} 行，请缩小选区。`;
      return 0;
    }

    const rowIds = await resolveRowIdsForRange(bounds.startRow, bounds.endRow);
    if (!rowIds || rowIds.length === 0) {
      noticeMessage.value = '未能读取全部选中行的稳定身份，未删除任何行。';
      return 0;
    }

    const result = await port.deleteRows({
      containerId: options.containerId.value,
      rowIds,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
      return 0;
    }
    noticeMessage.value = null;
    options.refreshWindow();
    return result.data?.deletedCount ?? rowIds.length;
  }

  // ---------- 拖动改手动行顺序（排序时禁止并说明原因）----------
  async function reorderRowsByIndices(
    draggedRowIndex: number,
    targetRowIndex: number,
    placement: GridDropPlacement
  ): Promise<boolean> {
    const allowedCheck = checkManualRowReorderAllowed(options.sorts.value);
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
    });
    if (!plan.ok) {
      noticeMessage.value = plan.message;
      return false;
    }
    if (!plan.changed) return true;

    const port = options.mutationPort.value;
    if (!port?.reorderRows) {
      noticeMessage.value = '当前视图未接入手动排序保存能力。';
      return false;
    }

    const moveStart = plan.movingRowIndices[0];
    const moveEnd = plan.movingRowIndices[plan.movingRowIndices.length - 1];
    const [movingRowIds, beforeRowId, afterRowId] = await Promise.all([
      resolveRowIdsForRange(moveStart, moveEnd),
      resolveSingleRowId(plan.beforeRowIndex),
      resolveSingleRowId(plan.afterRowIndex),
    ]);
    if (!movingRowIds || movingRowIds.length !== plan.movingRowIndices.length) {
      noticeMessage.value = '未能读取待移动行的稳定身份，未调整顺序。';
      return false;
    }

    const result = await port.reorderRows({
      containerId: options.containerId.value,
      rowIds: movingRowIds,
      beforeRowId,
      afterRowId,
    });
    if (!result.ok) {
      noticeMessage.value = result.message;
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
    const allowedCheck = checkManualRowReorderAllowed(options.sorts.value);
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
    commitColumnWidth,
    autoFitColumnWidth,
    onColumnResizeMouseDown,
    reorderColumns,
    onColumnHeaderDragStart,
    hideColumn,
    insertRowBelowActive,
    deleteSelectedRows,
    reorderRowsByIndices,
    onRowDragHandleMouseDown,
  };
}
