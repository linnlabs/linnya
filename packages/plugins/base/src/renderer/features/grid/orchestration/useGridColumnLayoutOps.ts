import type {
  BaseRowWindowSource,
  BaseView,
  BaseViewLayoutTarget,
  BaseWindowRow,
} from '@plugin/base/shared';
import { onBeforeUnmount, shallowRef, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import { storedColumnSlot } from '../functions/gridVisibleColumns';
import {
  clampColumnWidth,
  estimateAutoFitColumnWidth,
  planColumnHide,
  planColumnReorder,
  type GridDropPlacement,
} from '../functions/gridStructureOps';

export interface ColumnWidthPreview {
  readonly columnId: string;
  readonly width: number;
}

export interface ColumnDragState {
  readonly draggedColumnId: string;
  readonly targetColumnId: string | null;
  readonly placement: GridDropPlacement;
}

export interface GridColumnLayoutOpsOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly rowCount: Ref<number>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly allColumnIds: ComputedRef<readonly string[]>;
  readonly hiddenColumns?: ComputedRef<readonly BaseGridColumn[]>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly getCachedRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly getLoadedRowRange: () => { readonly first: number; readonly last: number };
  readonly noticeMessage: ShallowRef<string | null>;
  readonly noticeIsError: ShallowRef<boolean>;
  readonly getTranslate: () => GridTranslateFn;
}

/**
 * 编排列宽拖动/双击自适应、列拖序、列隐藏/恢复与视图布局修订跟踪。
 */
export function useGridColumnLayoutOps(options: GridColumnLayoutOpsOptions) {
  const columnWidthPreview = shallowRef<ColumnWidthPreview | null>(null);
  // 只在按住拖动期间有值。预览宽度会保留到持久化布局抵达，不能拿它判断“正在拖动”，参考线要在松手当下消失。
  const resizingColumnId = shallowRef<string | null>(null);
  const columnDrag = shallowRef<ColumnDragState | null>(null);

  let confirmedLayoutTarget: BaseViewLayoutTarget | null = options.source.value.layoutTarget ?? null;
  let savedResize: BaseViewLayoutTarget | null = null;

  function acceptSavedWidth(target: BaseViewLayoutTarget | undefined): void {
    if (!savedResize || !target) return;
    if (target.viewId === savedResize.viewId &&
        target.expectedLayoutRevision < savedResize.expectedLayoutRevision) return;
    savedResize = null;
    columnWidthPreview.value = null;
  }

  watch(options.source, nextSource => {
    confirmedLayoutTarget = nextSource.layoutTarget ?? null;
    acceptSavedWidth(nextSource.layoutTarget);
  });

  function currentLayoutTarget(): BaseViewLayoutTarget {
    return (
      confirmedLayoutTarget ??
      options.source.value.layoutTarget ?? {
        viewId: null,
        expectedLayoutRevision: 0,
      }
    );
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

  async function persistVisibleColumns(
    visibleColumns: BaseView['visibleColumns'],
    unavailableKey:
      | 'base.grid.column.resizeUnavailable'
      | 'base.grid.column.reorderUnavailable'
      | 'base.grid.column.hideUnavailable',
    onSaved?: (target: BaseViewLayoutTarget) => void
  ): Promise<boolean> {
    const translate = options.getTranslate();
    const saveViewColumns = options.source.value.operations?.saveViewColumns;
    if (!saveViewColumns) {
      options.noticeIsError.value = true;
      options.noticeMessage.value = formatGridMessage(translate, unavailableKey);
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
        options.noticeIsError.value = true;
        options.noticeMessage.value = resolveGridText(translate, receipt.message);
        return false;
      }
      const activeView = options.source.value.layoutTarget?.viewId ?? null;
      if (activeView === target.viewId || activeView === receipt.result.viewId) {
        updateLayoutRevision(receipt.result.revision, receipt.result.viewId);
      }
      onSaved?.({ viewId: receipt.result.viewId, expectedLayoutRevision: receipt.result.revision });
      options.noticeMessage.value = null;
      return true;
    } catch (error) {
      options.noticeIsError.value = true;
      options.noticeMessage.value =
        error instanceof Error
          ? resolveGridText(translate, error.message)
          : formatGridMessage(translate, unavailableKey);
      return false;
    }
  }

  async function commitColumnWidth(
    columnId: string,
    rawWidth: number,
    onSaved?: (target: BaseViewLayoutTarget) => void
  ): Promise<boolean> {
    const width = clampColumnWidth(rawWidth);
    const nextVisible: BaseView['visibleColumns'] = options.resolvedColumns.value.map(col =>
      col.id === columnId ? { columnId: col.id, width } : storedColumnSlot(col)
    );
    return persistVisibleColumns(nextVisible, 'base.grid.column.resizeUnavailable', onSaved);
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
    resizingColumnId.value = null;
    if (!preview || !active || preview.width === active.startWidth) {
      columnWidthPreview.value = null;
      return;
    }
    // 拖动预览留到包含新宽度的布局抵达，避免松手与持久化之间先回到旧宽度。
    void commitColumnWidth(preview.columnId, preview.width, saved => {
      if (columnWidthPreview.value !== preview) return;
      savedResize = saved;
      acceptSavedWidth(options.source.value.layoutTarget);
    }).then(ok => {
      if (!ok && columnWidthPreview.value === preview) {
        savedResize = null;
        columnWidthPreview.value = null;
      }
    });
  }

  function onColumnResizeMouseDown(columnId: string, currentWidth: number, event: MouseEvent): void {
    if (event.button !== 0) return;
    savedResize = null;
    resizeState = { columnId, startX: event.clientX, startWidth: currentWidth };
    resizingColumnId.value = columnId;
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
    const scanStart = Math.max(0, first - 40);
    const scanEnd = Math.min(options.rowCount.value - 1, last + 40);
    for (let i = scanStart; i <= scanEnd; i += 1) {
      const row = options.getCachedRow(i);
      if (!row) continue;
      samples.push(
        registration.formatDisplay(row.cells[columnId], {
          column,
          presentationText: row.presentation?.[columnId]?.text,
          translate: options.getTranslate(),
        })
      );
    }
    return commitColumnWidth(columnId, estimateAutoFitColumnWidth(column.label, samples));
  }

  async function reorderColumns(
    draggedColumnId: string,
    targetColumnId: string,
    placement: GridDropPlacement
  ): Promise<boolean> {
    const translate = options.getTranslate();
    const plan = planColumnReorder({
      columnIds: options.allColumnIds.value,
      draggedColumnId,
      targetColumnId,
      placement,
      translate,
    });
    if (!plan.ok) {
      options.noticeIsError.value = false;
      options.noticeMessage.value = plan.message;
      return false;
    }
    if (!plan.changed) return true;

    const columnById = new Map(options.resolvedColumns.value.map(col => [col.id, col]));
    const nextVisible: BaseView['visibleColumns'] = plan.orderedColumnIds.map(columnId => {
      const column = columnById.get(columnId);
      return column ? storedColumnSlot(column) : { columnId };
    });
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

  const COLUMN_DRAG_THRESHOLD_PX = 4;
  let pendingColumnDrag: {
    readonly columnId: string;
    readonly startX: number;
    readonly startY: number;
    readonly onClick?: () => void;
    startedDrag: boolean;
  } | null = null;

  function onColumnDragMove(event: MouseEvent): void {
    const press = pendingColumnDrag;
    if (press && !press.startedDrag) {
      const distance = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (distance < COLUMN_DRAG_THRESHOLD_PX) return;
      press.startedDrag = true;
      columnDrag.value = {
        draggedColumnId: press.columnId,
        targetColumnId: null,
        placement: 'after',
      };
    }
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
    const press = pendingColumnDrag;
    pendingColumnDrag = null;
    const active = columnDrag.value;
    columnDrag.value = null;
    if (press && !press.startedDrag) {
      press.onClick?.();
      return;
    }
    if (active && active.targetColumnId && active.targetColumnId !== active.draggedColumnId) {
      void reorderColumns(active.draggedColumnId, active.targetColumnId, active.placement);
    }
  }

  function onColumnHeaderDragStart(
    columnId: string,
    event: MouseEvent,
    pressOptions?: { readonly onClick?: () => void }
  ): void {
    if (event.button !== 0) return;
    if (columnId === options.allColumnIds.value[0]) {
      options.noticeIsError.value = false;
      options.noticeMessage.value = formatGridMessage(
        options.getTranslate(),
        'base.grid.column.titlePinnedReorder'
      );
      return;
    }
    cleanupColumnDragListeners();
    pendingColumnDrag = {
      columnId,
      startX: event.clientX,
      startY: event.clientY,
      onClick: pressOptions?.onClick,
      startedDrag: false,
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onColumnDragMove);
      window.addEventListener('mouseup', onColumnDragUp);
    }
  }

  async function hideColumn(columnId: string): Promise<boolean> {
    const translate = options.getTranslate();
    const plan = planColumnHide(options.allColumnIds.value, columnId, translate);
    if (!plan.ok) {
      options.noticeIsError.value = false;
      options.noticeMessage.value = plan.message;
      return false;
    }
    const columnById = new Map(options.resolvedColumns.value.map(col => [col.id, col]));
    const nextVisible: BaseView['visibleColumns'] = plan.remainingColumnIds.map(id => {
      const column = columnById.get(id);
      return column ? storedColumnSlot(column) : { columnId: id };
    });
    return persistVisibleColumns(nextVisible, 'base.grid.column.hideUnavailable');
  }

  async function restoreHiddenColumn(columnId: string): Promise<boolean> {
    if (options.allColumnIds.value.includes(columnId)) return true;
    const hiddenMatch = options.hiddenColumns?.value.find(col => col.id === columnId);
    const nextVisible: BaseView['visibleColumns'] = [
      ...options.resolvedColumns.value.map(storedColumnSlot),
      hiddenMatch ? storedColumnSlot(hiddenMatch) : { columnId },
    ];
    return persistVisibleColumns(nextVisible, 'base.grid.column.hideUnavailable');
  }

  onBeforeUnmount(() => {
    cleanupResizeListeners();
    cleanupColumnDragListeners();
    resizeState = null;
    resizingColumnId.value = null;
    columnWidthPreview.value = null;
    columnDrag.value = null;
  });

  return {
    columnWidthPreview,
    resizingColumnId,
    columnDrag,
    currentLayoutTarget,
    updateLayoutRevision,
    commitColumnWidth,
    autoFitColumnWidth,
    onColumnResizeMouseDown,
    reorderColumns,
    onColumnHeaderDragStart,
    hideColumn,
    restoreHiddenColumn,
  };
}
