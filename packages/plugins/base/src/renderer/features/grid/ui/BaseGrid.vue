<script setup lang="ts">
import { isEditableEventTarget } from '../../../shared/functions/isEditableEventTarget';
import type {
  BaseFilter,
  BaseRecoverableGenerationBatch,
  BaseView,
  BaseViewOrder,
} from '@plugin/base/shared';
import { useHoverTooltipService } from '@linnya/renderer-ui';
import { computed, onDeactivated } from 'vue';
import { defaultGridText } from '../../localization/messages';
import type { GridCellEditorRegistration, GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  formatGridMessage,
  type GridMessageKey,
} from '../definitions/gridMessages';
import {
  BASE_GRID_HEADER_HEIGHT,
  type BaseGridColumn,
  type BaseGridDateGroupUnit,
  type BaseGridRowHeight,
  type BaseGridTableSource,
  type BaseQueryRowReader,
} from '../definitions/gridTypes';
import type { BaseGridTaskActionRequest } from '../definitions/taskTypes';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
} from '../functions/cellEditors';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import { taskColumnHolders } from '../functions/taskColumns';
import { formatInvalidReferenceNotices } from '../functions/gridColumnMenu';
import { filteredColumnIds } from '../functions/columnChoiceFilter';
import { countFilterConditions } from '../functions/gridViewQuery';
import type { GenerationKind } from '../functions/gridGeneration';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import { useGridNotifications, useTaskNotifications } from '../orchestration/useGridNotifications';
import { useTableUndoNotifications } from '../orchestration/useTableUndoNotifications';
import { useGridEmptyTableActions } from '../orchestration/useGridEmptyTableActions';
import { useGridRowMenu } from '../orchestration/useGridRowMenu';
import {
  checkManualRowReorderAllowed,
  resolveRowActionAvailability,
} from '../functions/gridStructureOps';
import { useGridAddColumn } from '../orchestration/useGridAddColumn';
import { useGridGeneration } from '../orchestration/useGridGeneration';
import { useGridHoverState } from '../orchestration/useGridHoverState';
import { useGridRuntime } from '../orchestration/useGridRuntime';
import { useGridTasks } from '../orchestration/useGridTasks';
import BaseGridHeader from './BaseGridHeader.vue';
import BaseGridRows from './BaseGridRows.vue';
import BaseGridNewColumnPopover, {
  type BaseGridAddColumnRequest,
} from './BaseGridNewColumnPopover.vue';
import BaseGridOverlays from './BaseGridOverlays.vue';
import BaseGridAddRowFooter from './BaseGridAddRowFooter.vue';
import BaseGridBatchActionBar from './BaseGridBatchActionBar.vue';
import BaseGridEmptyGuide from './BaseGridEmptyGuide.vue';
import BaseGridNoColumnsEmpty from './BaseGridNoColumnsEmpty.vue';
import BaseGridStatusBanners from './BaseGridStatusBanners.vue';
import BaseGridSummaryFooter from './BaseGridSummaryFooter.vue';

const emit = defineEmits<{
  openRowDetail: [rowId: string];
  openCell: [rowId: string, columnId: string];
  openModelSettings: [kind: GenerationKind];
  taskAction: [request: BaseGridTaskActionRequest];
  addRow: [];
  addColumn: [request: BaseGridAddColumnRequest];
  importCsv: [];
  'update:order': [order: BaseViewOrder];
  'update:group': [group: BaseView['group']];
  'update:collapsedGroupKeys': [keys: readonly string[]];
  'update:frozenColumnCount': [count: number];
  filterByColumn: [columnId: string];
  'update:filter': [filter: BaseFilter];
  clearFilter: [];
}>();

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    /** 按给定查询读全表；缺省时按表数据源读，供独立网格与开发页使用。 */
    tableRows?: BaseQueryRowReader;
    columns?: readonly BaseGridColumn[];
    hiddenColumns?: readonly BaseGridColumn[];
    titleColumnId?: string | null;
    frozenColumnCount?: number;
    /** 正在编辑、可能还没保存完的筛选；列头的勾选与标记按它显示。缺省时用表数据源当前的筛选。 */
    filter?: BaseView['filter'];
    groupColumnId?: string;
    groupDateUnit?: BaseGridDateGroupUnit;
    collapsedGroupKeys?: readonly string[];
    invalidReferences?: BaseView['invalidReferences'];
    editorRegistry?: GridCellEditorRegistry;
    rowHeight?: BaseGridRowHeight;
    insertIndicator?: { readonly columnId: string; readonly side: 'left' | 'right' } | null;
    addColumnActive?: boolean;
    prefetchEnabled?: boolean;
    bottomInset?: number;
    clipboardWriter?: GridClipboardWriter;
    copyLimits?: GridCopyLimits;
    pasteLimits?: GridPasteLimits;
    emptyText?: string;
    ariaLabel?: string;
    showAddRow?: boolean;
    showAddColumn?: boolean;
    showImportCsv?: boolean;
    activeDetailRowId?: string | null;
    recoverableGenerationBatches?: readonly BaseRecoverableGenerationBatch[];
    /** 由外层视图工具条原地承接勾选后的批量操作条时置为 true，网格内不再插入推挤行的顶部条。 */
    externalBatchBar?: boolean;
    translate?: (message: string) => string;
  }>(),
  {
    tableRows: undefined,
    columns: undefined,
    hiddenColumns: undefined,
    titleColumnId: null,
    frozenColumnCount: undefined,
    filter: undefined,
    groupColumnId: undefined,
    groupDateUnit: undefined,
    collapsedGroupKeys: undefined,
    invalidReferences: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    rowHeight: 36,
    insertIndicator: null,
    addColumnActive: false,
    prefetchEnabled: true,
    bottomInset: 0,
    clipboardWriter: undefined,
    copyLimits: undefined,
    pasteLimits: undefined,
    emptyText: undefined,
    ariaLabel: undefined,
    showAddRow: undefined,
    showAddColumn: undefined,
    showImportCsv: false,
    activeDetailRowId: null,
    recoverableGenerationBatches: undefined,
    externalBatchBar: false,
    translate: defaultGridText,
  }
);

const shouldShowAddColumn = computed(
  () => props.showAddColumn ?? Boolean(props.table.source.columnOperations)
);

const grid = useGridRuntime({
  table: computed(() => props.table),
  tableRows: computed(() => props.tableRows ?? readRowsByQuery(props.table.source)),
  columns: computed(() => props.columns),
  showAddColumn: shouldShowAddColumn,
  hiddenColumns: computed(() => props.hiddenColumns ?? props.table.hiddenColumns),
  titleColumnId: computed<string | null>(() => props.titleColumnId ?? null),
  frozenColumnCount: computed(() => props.frozenColumnCount),
  filter: computed(() => props.filter),
  groupColumnId: computed(() => props.groupColumnId ?? props.table.groupColumnId),
  groupDateUnit: computed(() => props.groupDateUnit ?? props.table.groupDateUnit),
  collapsedGroupKeys: computed(() => props.collapsedGroupKeys),
  editorRegistry: computed(() => props.editorRegistry),
  rowHeight: computed(() => props.rowHeight),
  prefetchEnabled: computed(() => props.prefetchEnabled),
  bottomInset: computed(() => props.bottomInset),
  clipboardWriter: computed(() => props.clipboardWriter),
  copyLimits: props.copyLimits,
  pasteLimits: props.pasteLimits,
  translate: computed(() => props.translate),
  onCellWriteConfirmed: (rowId, columnId, version) => {
    generation.notifyCellWriteConfirmed(rowId, columnId, version);
  },
  onOpenCell: (rowId, columnId) => emit('openCell', rowId, columnId),
  onOpenRowDetail: rowId => {
    emit('openRowDetail', rowId);
  },
  onUpdateOrder: order => {
    emit('update:order', order);
  },
  onUpdateGroup: group => {
    emit('update:group', group);
  },
  onUpdateCollapsedGroupKeys: keys => {
    emit('update:collapsedGroupKeys', keys);
  },
  onUpdateFrozenColumnCount: count => {
    emit('update:frozenColumnCount', count);
  },
  onFilterByColumn: columnId => {
    emit('filterByColumn', columnId);
  },
  onUpdateFilter: filter => {
    emit('update:filter', filter);
  },
  onInsertColumn: ({ column, side, anchorEl }) => {
    requestAddOrInsertColumn({
      anchorEl,
      placement: {
        anchorColumnId: column.id,
        anchorColumnLabel: column.label,
        side,
      },
    });
  },
  onOpenRowMenuFromHandle: (rowIndex, record, anchorEl) => {
    openRowActionMenu(rowIndex, record, anchorEl, null);
  },
});

const {
  viewportRef,
  resolvedColumns,
  columnSplit,
  frozenLeftEntries,
  virtualColumns,
  horizontalMetrics,
  geometry,
  viewportHeight,
  physicalScrollTop,
  scrollLeft,
  rowWindow,
  renderedRows,
  rowCount,
  totalRecordCount,
  isCountLoaded,
  gridFind,
  rowSelection,
  batchActionBusy,
  canBatchEdit,
  batchEditDialogOpen,
  batchEditError,
  openBatchEditDialog,
  closeBatchEditDialog,
  batchSetCheckedColumnValues,
  batchCopyCheckedRows,
  batchDeleteCheckedRows,
  isActiveCellMounted,
  editController,
  pasteAndFill,
  structureOps,
  undoHistory,
  columnMenu,
  statistics,
  hiddenColumns: resolvedHiddenColumns,
  sorts,
  selectionState,
  selectionBounds,
  resetSelection,
  dismissCellSelection,
  onViewportScroll,
  onViewportWheel,
  onViewportKeydown,
  onViewportCopy,
  onViewportCut,
  onViewportPaste,
  onBodyDragOver,
  onBodyDragLeave,
  onBodyDrop,
  onViewportFocusIn,
  onViewportFocusOut,
  onBodyMouseDown,
  onBodyDoubleClick,
  handleEditorCommit,
  commitDirectValueAndMove,
  handleEditorCancel,
  creatingInlineOption,
  createInlineOption,
  creatingLinkedRow,
  createLinkedRowInSession,
  locateEditedCell,
  handleConflictUseMine,
  handleConflictUseLatest,
  exposed,
} = grid;



function onGridRootKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  if (
    event.key === 'Escape' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.isComposing &&
    !isEditableEventTarget(event.target) &&
    editController.session.value === null &&
    openRowMenu.value === null &&
    columnMenu.openMenu.value === null &&
    (rowSelection.hasSelection.value || selectionState.value.active)
  ) {
    event.preventDefault();
    if (rowSelection.hasSelection.value) rowSelection.clearSelection();
    if (selectionState.value.active) {
      resetSelection();
      viewportRef.value?.focus({ preventScroll: true });
    }
    return;
  }
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return;
  const lowerKey = event.key.toLowerCase();

  if (!event.shiftKey && lowerKey === 'f') {
    event.preventDefault();
    gridFind.openFind();
    return;
  }

  if (isEditableEventTarget(event.target) || editController.session.value !== null) {
    return;
  }
  if (lowerKey === 'z') {
    event.preventDefault();
    if (event.shiftKey) void undoHistory.redo();
    else void undoHistory.undo();
    return;
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && lowerKey === 'y') {
    event.preventDefault();
    void undoHistory.redo();
  }
}

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const canResizeColumns = computed(() => Boolean(props.table.source.operations?.saveViewColumns));
const canReorderColumns = computed(() => Boolean(props.table.source.operations?.saveViewColumns));
const canHideColumns = computed(
  () => Boolean(props.table.source.operations?.saveViewColumns) && resolvedColumns.value.length > 1
);
const rowActionAvailability = computed(() =>
  resolveRowActionAvailability(props.table.source.operations)
);
const canInsertRows = computed(() => rowActionAvailability.value.canInsertBelow);
const canPasteTable = computed(() =>
  Boolean(props.table.source.operations?.addRow && props.table.source.operations?.writeCells)
);
const canDuplicateRows = computed(() => rowActionAvailability.value.canDuplicate);
const hasActiveFilter = computed(() => countFilterConditions(props.table.filter) > 0);
// 行窗口和全表统计可能先后到达。只要有统计结果，页脚条数就必须与合计取自同一快照。
const footerSummary = computed(() =>
  statistics.snapshot.value ?? { count: totalRecordCount.value, columns: {} }
);
const showEmptyGuide = computed(
  () => resolvedColumns.value.length > 0 && isCountLoaded.value && totalRecordCount.value === 0
);
const shouldShowAddRow = computed(
  () => (props.showAddRow ?? canInsertRows.value) && !showEmptyGuide.value
);
const { emptyGuideHint, handleEmptyGuideAddRow, handleEmptyGuidePasteTable, handleEmptyGuideImportCsv } =
  useGridEmptyTableActions(grid, () => props.translate, () => emit('addRow'), () => emit('importCsv'));

const canDeleteRows = computed(() => rowActionAvailability.value.canDelete);
const hasRowReorderPort = computed(() =>
  Boolean(props.table.source.operations?.moveRow || props.table.source.operations?.moveRows)
);
const activeMenuColumnId = computed(() =>
  columnMenu.openMenu.value?.kind === 'column' ? columnMenu.openMenu.value.column.id : null
);
const activeFilterColumnIds = computed(() => filteredColumnIds(props.filter ?? props.table.filter));
const invalidReferenceNotices = computed(() =>
  formatInvalidReferenceNotices(
    props.invalidReferences ?? props.table.invalidReferences,
    props.translate
  )
);
const rowReorderCheck = computed(() => checkManualRowReorderAllowed(sorts.value, props.translate));

useHoverTooltipService();

const {
  hoveredRowIndex,
  hoveredCell,
  onBodyMouseMove,
  onBodyMouseLeave,
  shouldShowRowExpandButton,
} = useGridHoverState({
  hasRowReorderPort,
  getDraggedRowIndex: () => structureOps.rowDrag.value?.draggedRowIndex ?? null,
  isRowActive,
  isRowEditing,
});

function isRowEditing(rowId: string | undefined): boolean {
  return Boolean(rowId && editController.session.value?.rowId === rowId);
}

function isRowActive(rowIndex: number): boolean {
  return selectionState.value.active?.rowIndex === rowIndex;
}

const allColumns = computed(() => [...resolvedColumns.value, ...resolvedHiddenColumns.value]);
const taskHolders = computed(() => taskColumnHolders(allColumns.value));
const selectedRowIds = computed<readonly string[]>(() => {
  if (
    rowSelection.state.value.mode === 'explicit' &&
    rowSelection.state.value.selectedIds.length > 0
  ) {
    return rowSelection.state.value.selectedIds;
  }
  const bounds = selectionBounds.value;
  if (!bounds) return [];
  const ids: string[] = [];
  for (const item of renderedRows.value) {
    if (item.kind !== 'data' || !item.record) continue;
    if (item.slot.index >= bounds.startRow && item.slot.index <= bounds.endRow) {
      ids.push(item.record.rowId);
    }
  }
  return ids;
});

const generation = useGridGeneration({
  table: computed(() => props.table),
  allColumns,
  totalRowCount: rowCount,
  selectedRowIds,
  translate: computed(() => props.translate),
  recoverableBatches: computed(() => props.recoverableGenerationBatches ?? []),
});
const tasks = useGridTasks({
  table: computed(() => props.table),
  translate: computed(() => props.translate),
  onEmitAction: req => emit('taskAction', req),
});

function openGenerationRolloutById(columnId: string): void {
  const col = allColumns.value.find(c => c.id === columnId);
  if (col) generation.openRunDialog(col);
}

useGridNotifications(grid, () => props.table.containerId, () => props.translate);
useTableUndoNotifications(undoHistory, () => props.translate);
useTaskNotifications(tasks);

const { openRowMenu, openRowActionMenu, handleOpenRowDetail, handleRowHandleClick,
  closeRowMenu, handleBodyContextMenu, handleRowMenuAction } =
  useGridRowMenu(grid, rowId => emit('openRowDetail', rowId));

// 编辑中的格因“不允许重复”被拒时，打开占用这个值的记录。编辑器留着，输入的内容不丢。
function openUniqueConflictRecord(): void {
  const rowId = editController.session.value?.uniqueConflict?.rowId;
  if (rowId) emit('openRowDetail', rowId);
}

const {
  internalAddPopover, effectiveInsertIndicator, effectiveAddColumnActive, requestAddOrInsertColumn,
  handleHeaderAddColumn, closeInternalAddPopover, submitInternalAddPopover, handleTaskTypeChange,
} = useGridAddColumn({
  get table() { return props.table; },
  get translate() { return props.translate; },
  get insertIndicator() { return props.insertIndicator; },
  get addColumnActive() { return props.addColumnActive; },
  onAddColumn: request => emit('addColumn', request),
  hasColumnOperations: () => columnMenu.hasColumnOperations.value,
  currentLayoutTarget: structureOps.currentLayoutTarget,
  updateLayoutRevision: structureOps.updateLayoutRevision,
  recordStep: undoHistory.recordStep,
});

function handleViewportScroll(): void {
  if (openRowMenu.value) openRowMenu.value = null;
  onViewportScroll();
}

onDeactivated(() => {
  // KeepAlive 暂存网格时不会卸载，换到卡片视图后不能继续操作旧选区的标注。
  pasteAndFill.clearIssues();
  editController.cancelEdit();
  resetSelection();
  closeRowMenu();
  columnMenu.closeMenu();
  columnMenu.closeDialog();
  generation.closeDialog();
  tasks.cancelPendingDialog();
  closeBatchEditDialog();
  closeInternalAddPopover();
});

defineExpose({
  ...exposed,
  setAllGroupsCollapsed: grid.grouping.setAllGroupsCollapsed,
  dismissCellSelection,
  openGenerationCreateDialog: generation.openCreateDialog,
  openGenerationRunDialog: generation.openRunDialog,
  getGenerationBannerBatch: () => generation.activeBannerBatch.value,
  regenerateCell: generation.regenerateCell,
});
</script>

<template>
  <section
    class="base-grid"
    :data-row-height="props.rowHeight"
    :data-multi-frozen="columnSplit.frozenLeftColumns.length > 1 ? 'true' : undefined"
    :data-clip-left="horizontalMetrics.hasLeftClip ? 'true' : 'false'"
    :data-clip-right="horizontalMetrics.hasRightClip ? 'true' : 'false'"
    :data-row-reorder-disabled="!rowReorderCheck.allowed ? 'true' : undefined"
    @mousedown.left.self="dismissCellSelection"
    @keydown="onGridRootKeydown"
  >
    <BaseGridBatchActionBar
      v-if="!props.externalBatchBar && rowSelection.hasSelection.value"
      :selected-count="rowSelection.selectedCount.value"
      :can-edit="canBatchEdit"
      :can-delete="canDeleteRows"
      :busy="batchActionBusy || rowSelection.busy.value"
      :translate="translate"
      @edit="openBatchEditDialog"
      @copy="void batchCopyCheckedRows()"
      @delete="void batchDeleteCheckedRows()"
      @clear="rowSelection.clearSelection"
    />
    <BaseGridStatusBanners
      :invalid-reference-notices="invalidReferenceNotices"
      :copy-state="grid.copyController.state.value"
      @cancel-copy="grid.copyController.cancelCopy"
      :generation-batch="generation.activeBannerBatch.value"
      :generation-batches="generation.bannerBatches.value"
      :translate="translate"
      @stop-generation="generation.stopBatch"
      @retry-generation-failed="generation.retryFailed"
      @continue-generation-remaining="generation.continueRemaining"
      @open-generation-rollout="openGenerationRolloutById"
      @open-model-settings="emit('openModelSettings', $event)"
      @dismiss-generation="generation.dismissBatch"
    />
    <div v-if="resolvedColumns.length === 0" class="base-grid__empty">
      <BaseGridNoColumnsEmpty
        :can-add-column="shouldShowAddColumn"
        :text="emptyText"
        :translate="translate"
        @add-column="
          anchorEl => {
            if (anchorEl) requestAddOrInsertColumn({ anchorEl });
          }
        "
      />
    </div>
    <div
      v-else
      ref="viewportRef"
      class="base-grid__viewport"
      role="grid"
      aria-multiselectable="true"
      :tabindex="isActiveCellMounted ? -1 : 0"
      :aria-label="ariaLabel ?? translate('base.document.label')"
      :aria-rowcount="rowCount + 1"
      :aria-colcount="resolvedColumns.length + (columnSplit.addColumnWidth > 0 ? 1 : 0) + (columnSplit.taskColumnWidth > 0 ? 1 : 0)"
      @scroll="handleViewportScroll"
      @wheel="onViewportWheel"
      @mousedown.left.self="dismissCellSelection"
      @keydown="onViewportKeydown"
      @copy="onViewportCopy"
      @cut="onViewportCut"
      @paste="onViewportPaste"
      @focusin="onViewportFocusIn"
      @focusout="onViewportFocusOut"
    >
      <BaseGridHeader
        :resolved-columns="resolvedColumns"
        :column-split="columnSplit"
        :frozen-left-entries="frozenLeftEntries"
        :virtual-columns="virtualColumns"
        :horizontal-metrics="horizontalMetrics"
        :sorts="sorts"
        :filtered-column-ids="activeFilterColumnIds"
        :column-drag="structureOps.columnDrag.value"
        :insert-indicator="effectiveInsertIndicator"
        :can-resize-columns="canResizeColumns"
        :resizing-column-id="structureOps.resizingColumnId.value"
        :resize-guide-height="BASE_GRID_HEADER_HEIGHT + viewportHeight"
        :can-reorder-columns="canReorderColumns"
        :can-hide-columns="canHideColumns"
        :can-add-column="shouldShowAddColumn"
        :add-column-active="effectiveAddColumnActive"
        :has-column-operations="columnMenu.hasColumnOperations.value"
        :has-generation-port="generation.hasGenerationPort.value"
        :has-task-port="tasks.hasTaskPort.value"
        :get-generation-header-state="generation.getColumnHeaderState"
        :active-menu-column-id="activeMenuColumnId"
        :row-select-all-checked="rowSelection.allSelected.value"
        :row-select-all-indeterminate="rowSelection.indeterminate.value"
        :has-row-selection="rowSelection.hasSelection.value"
        :total-data-row-count="rowSelection.totalDataRowCount.value"
        :has-row-reorder-port="hasRowReorderPort"
        :actions-label="translate('base.grid.actions')"
        :translate="translate"
        @resize-start="structureOps.onColumnResizeMouseDown"
        @resize-auto-fit="structureOps.autoFitColumnWidth"
        @reorder-start="structureOps.onColumnHeaderDragStart"
        @open-column-menu="columnMenu.openColumnMenu"
        @add-column="handleHeaderAddColumn"
        @stop-generation="generation.stopBatch"
        @toggle-select-all-rows="rowSelection.toggleSelectAll"
      />

      <BaseGridRows
        :grid="grid"
        :table="props.table"
        :row-height="props.rowHeight"
        :active-detail-row-id="props.activeDetailRowId"
        :translate="translate"
        :generation="generation"
        :tasks="tasks"
        :hovered-cell="hoveredCell"
        :hovered-row-index="hoveredRowIndex"
        :open-row-menu="openRowMenu"
        :insert-indicator="effectiveInsertIndicator"
        :row-reorder-allowed="rowReorderCheck.allowed"
        :has-row-reorder-port="hasRowReorderPort"
        :is-row-editing="isRowEditing"
        :should-show-row-expand-button="shouldShowRowExpandButton"
        :handle-open-row-detail="handleOpenRowDetail"
        :handle-open-unique-conflict="openUniqueConflictRecord"
        :handle-row-handle-click="handleRowHandleClick"
        @mousedown="onBodyMouseDown"
        @dblclick="onBodyDoubleClick"
        @contextmenu="handleBodyContextMenu"
        @mousemove="onBodyMouseMove"
        @mouseleave="onBodyMouseLeave"
        @dragover="onBodyDragOver"
        @dragleave="onBodyDragLeave"
        @drop="onBodyDrop"
        @open-model-settings="emit('openModelSettings', $event)"
      />
      <BaseGridEmptyGuide
        v-if="showEmptyGuide"
        :has-active-filter="hasActiveFilter"
        :can-add-row="props.showAddRow ?? canInsertRows"
        :can-paste="canPasteTable"
        :show-import-csv="props.showImportCsv"
        :hint-message="emptyGuideHint"
        :translate="translate"
        @add-row="handleEmptyGuideAddRow"
        @paste-table="void handleEmptyGuidePasteTable()"
        @import-csv="handleEmptyGuideImportCsv"
        @clear-filter="emit('clearFilter')"
      />
      <BaseGridAddRowFooter
        v-if="shouldShowAddRow"
        :content-width="horizontalMetrics.totalContentWidth"
        :label="tGrid('base.grid.row.addAtBottom')"
        @add-row="handleEmptyGuideAddRow"
      />
      <div
        v-if="geometry.bottomInset"
        :style="{ height: `${geometry.bottomInset}px` }"
        aria-hidden="true"
        @mousedown.left.self="dismissCellSelection"
      />
    </div>

    <div v-if="$slots['bottom-overlay']" class="base-grid__bottom-overlay">
      <slot name="bottom-overlay" />
    </div>
    <BaseGridSummaryFooter
      v-if="resolvedColumns.length > 0"
      :column-split="columnSplit"
      :virtual-columns="virtualColumns"
      :scroll-left="scrollLeft"
      :selected-statistics="statistics.selectedMap.value"
      :snapshot="footerSummary"
      :loading="statistics.loading.value"
      :has-statistics-port="statistics.hasStatisticsPort.value"
      :translate="translate"
      @select-statistic="(columnId, choice) => void statistics.selectStatistic(columnId, choice)"
    />

    <BaseGridOverlays
      :table="props.table"
      :viewport-el="viewportRef"
      :physical-scroll-top="physicalScrollTop"
      :scroll-left="scrollLeft"
      :visible-first-row="rowWindow.visibleFirst"
      :visible-last-row="rowWindow.visibleLast"
      :all-columns="allColumns"
      :hidden-columns="resolvedHiddenColumns"
      :total-row-count="rowCount"
      :selected-row-ids="selectedRowIds"
      :edit-controller="editController"
      :column-menu="columnMenu"
      :generation="generation"
      :paste-and-fill="pasteAndFill"
      :tasks="tasks"
      :open-row-menu="openRowMenu"
      :can-duplicate-rows="canDuplicateRows"
      :can-insert-rows="canInsertRows"
      :can-delete-rows="canDeleteRows"
      :row-reorder-blocked-reason="hasRowReorderPort && !rowReorderCheck.allowed ? rowReorderCheck.reason : null"
      :batch-edit-open="batchEditDialogOpen"
      :batch-edit-columns="resolvedColumns"
      :batch-edit-selected-count="rowSelection.selectedCount.value"
      :batch-edit-submitting="batchActionBusy"
      :batch-edit-error="batchEditError"
      :translate="translate"
      :on-commit-edit="handleEditorCommit"
      :on-commit-direct-value="commitDirectValueAndMove"
      :on-cancel-edit="handleEditorCancel"
      :creating-inline-option="creatingInlineOption"
      :on-create-inline-option="name => void createInlineOption(name)"
      :creating-linked-row="creatingLinkedRow"
      :on-create-linked-row="payload => void createLinkedRowInSession(payload)"
      :on-conflict-use-mine="handleConflictUseMine"
      :on-conflict-use-latest="handleConflictUseLatest"
      :on-locate-edited-cell="locateEditedCell"
      :on-open-unique-conflict="openUniqueConflictRecord"
      @open-model-settings="emit('openModelSettings', $event)"
      @close-row-menu="closeRowMenu"
      @select-row-menu-action="handleRowMenuAction"
      @close-batch-edit="closeBatchEditDialog"
      @submit-batch-edit="({ columnId, value }) => void batchSetCheckedColumnValues(columnId, value)"
    />

    <BaseGridNewColumnPopover
      v-if="internalAddPopover"
      :visible="true"
      :anchor-el="internalAddPopover.anchorEl"
      :placement="internalAddPopover.placement"
      :busy="internalAddPopover.busy"
      :error="internalAddPopover.error"
      :similar-name="internalAddPopover.similarName"
      :default-target-table-id="props.table.containerId"
      :task-holders="taskHolders"
      :has-records="internalAddPopover.hasRecords"
      :translate="translate"
      @update:task-type="kind => void handleTaskTypeChange(kind)"
      @close="closeInternalAddPopover"
      @submit="payload => void submitInternalAddPopover(payload)"
    />
  </section>
</template>
