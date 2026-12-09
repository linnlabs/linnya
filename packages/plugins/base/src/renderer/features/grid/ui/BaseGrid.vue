<script setup lang="ts">
import type {
  BaseRecoverableGenerationBatch,
  BaseView,
  BaseViewOrder,
  BaseWindowRow,
} from '@plugin/base/shared';
import { useHoverTooltipService } from '@linnya/renderer-ui';
import { computed, getCurrentInstance, nextTick, onDeactivated, shallowRef } from 'vue';
import { defaultGridText } from '../../localization/messages';
import type { GridCellEditorRegistration, GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
} from '../definitions/gridMessages';
import {
  BASE_GRID_HEADER_HEIGHT,
  type BaseGridColumn,
  type BaseGridDateGroupUnit,
  type BaseGridRowHeight,
  type BaseGridTableSource,
  type GridRowMenuActionId,
} from '../definitions/gridTypes';
import type { BaseGridTaskActionRequest } from '../definitions/taskTypes';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  computeMultilineEditorMaxHeight,
  shouldOpenMultilineEditorUpward,
} from '../functions/cellEditors';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import { formatInvalidReferenceNotices } from '../functions/gridColumnMenu';
import { countFilterConditions } from '../functions/gridViewQuery';
import type { GenerationCellState, GenerationKind } from '../functions/gridGeneration';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import { resolveGridStatusBanner } from '../functions/gridStatusBanner';
import {
  checkManualRowReorderAllowed,
  resolveRowActionAvailability,
} from '../functions/gridStructureOps';
import { useGridGeneration } from '../orchestration/useGridGeneration';
import { useGridHoverState } from '../orchestration/useGridHoverState';
import { useGridRuntime } from '../orchestration/useGridRuntime';
import { useGridTasks } from '../orchestration/useGridTasks';
import BaseGridFrozenLeftCell from './BaseGridFrozenLeftCell.vue';
import BaseGridGroupRow from './BaseGridGroupRow.vue';
import BaseGridHeader from './BaseGridHeader.vue';
import BaseGridNewColumnPopover, {
  type BaseGridAddColumnRequest,
  type BaseGridNewColumnPlacement,
  type BaseGridNewColumnSubmitPayload,
} from './BaseGridNewColumnPopover.vue';
import BaseGridOverlays from './BaseGridOverlays.vue';
import BaseGridAddRowFooter from './BaseGridAddRowFooter.vue';
import BaseGridBatchActionBar from './BaseGridBatchActionBar.vue';
import BaseGridEmptyGuide from './BaseGridEmptyGuide.vue';
import BaseGridNoColumnsEmpty from './BaseGridNoColumnsEmpty.vue';
import BaseGridStatusBanners from './BaseGridStatusBanners.vue';
import BaseGridSummaryFooter from './BaseGridSummaryFooter.vue';
import BaseGridRowActionCell from './BaseGridRowActionCell.vue';
import BaseGridRowNumberCell from './BaseGridRowNumberCell.vue';
import type { GridOpenRowMenu } from './BaseGridRowMenu.vue';
import BaseGridVirtualTrack from './BaseGridVirtualTrack.vue';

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
  clearFilter: [];
}>();

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns?: readonly BaseGridColumn[];
    hiddenColumns?: readonly BaseGridColumn[];
    frozenColumnCount?: number;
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
    columns: undefined,
    hiddenColumns: undefined,
    frozenColumnCount: undefined,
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
  grouping,
  activeGroupColumn,
  groupDateUnit,
  addingGroupKeyId,
  canAddRowInGroup,
  createRowInGroup,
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
  copyController,
  pasteAndFill,
  structureOps,
  undoHistory,
  columnMenu,
  statistics,
  hiddenColumns,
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
  isCellImageDropTarget,
  imageUploadNotice,
  clearImageUploadNotice,
  onFillHandleMouseDown,
  getCellIssue,
  fillPreviewBounds,
  isCellInFillPreview,
  isFillHandleCell,
  onViewportFocusIn,
  onViewportFocusOut,
  onBodyMouseDown,
  consumePointerHandledRowHandle,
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
  handleEditorBlurOutside,
  isGridCellActive,
  isGridCellSelected,
  ensureRowActiveForDetail,
  selectRowForMenu,
  exposed,
} = useGridRuntime({
  table: computed(() => props.table),
  columns: computed(() => props.columns),
  showAddColumn: shouldShowAddColumn,
  hiddenColumns: computed(() => props.hiddenColumns ?? props.table.hiddenColumns),
  frozenColumnCount: computed(() => props.frozenColumnCount),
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

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, [contenteditable="true"]'));
}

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

const maxEditorHeight = computed(() =>
  computeMultilineEditorMaxHeight(viewportHeight.value, props.rowHeight)
);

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
const showEmptyGuide = computed(
  () => resolvedColumns.value.length > 0 && isCountLoaded.value && totalRecordCount.value === 0
);
const shouldShowAddRow = computed(
  () => (props.showAddRow ?? canInsertRows.value) && !showEmptyGuide.value
);
const emptyGuideHint = shallowRef<string | null>(null);
const currentInstance = getCurrentInstance();

function handleEmptyGuideAddRow(): void {
  emptyGuideHint.value = null;
  const hasHostListener = Boolean(currentInstance?.vnode.props?.onAddRow);
  if (hasHostListener) {
    emit('addRow');
  } else {
    void exposed.insertRowBelowActiveAndSelectFirstCell();
  }
}

async function handleEmptyGuidePasteTable(): Promise<void> {
  emptyGuideHint.value = null;
  try {
    const readText =
      typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'
        ? navigator.clipboard.readText.bind(navigator.clipboard)
        : null;
    if (readText) {
      const text = await readText();
      if (text && text.trim().length > 0) {
        await pasteAndFill.pasteClipboardData({ text });
        return;
      }
    }
  } catch {
    // 剪贴板读取被拒时引导用户直接使用快捷键粘贴。
  }
  viewportRef.value?.focus({ preventScroll: true });
  emptyGuideHint.value = tGrid('base.grid.emptyGuide.pasteHint');
}

function handleEmptyGuideImportCsv(): void {
  emptyGuideHint.value = null;
  emit('importCsv');
}
const canDeleteRows = computed(() => rowActionAvailability.value.canDelete);
const hasRowReorderPort = computed(() =>
  Boolean(props.table.source.operations?.moveRow || props.table.source.operations?.moveRows)
);
const activeMenuColumnId = computed(() =>
  columnMenu.openMenu.value?.kind === 'column' ? columnMenu.openMenu.value.column.id : null
);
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
  shouldShowRowDragHandle,
  shouldShowRowExpandButton,
} = useGridHoverState({
  hasRowReorderPort,
  getDraggedRowIndex: () => structureOps.rowDrag.value?.draggedRowIndex ?? null,
  isRowActive,
  isRowEditing,
});

const allColumns = computed(() => [...resolvedColumns.value, ...hiddenColumns.value]);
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

function isCellHoveredOrActive(rowIndex: number, columnId: string): boolean {
  const h = hoveredCell.value;
  if (h && h.rowIndex === rowIndex && h.columnId === columnId) return true;
  const active = selectionState.value.active;
  return Boolean(active && active.rowIndex === rowIndex && active.columnId === columnId);
}

function getVisibleGenerationBadge(
  rowIndex: number,
  column: BaseGridColumn,
  record: BaseWindowRow | undefined
): GenerationCellState | null {
  if (!column.generation || !record || isInlineEditingCell(record.rowId, column.id)) return null;
  const state = generation.getCellState(column, record);
  if (state.kind !== 'idle') return state;
  if (generation.hasGenerationPort.value && isCellHoveredOrActive(rowIndex, column.id)) {
    return state;
  }
  return null;
}

function isGenerationColumnActive(columnId: string): boolean {
  return generation.getColumnBatch(columnId)?.stats.isRunning ?? false;
}

function openGenerationRolloutById(columnId: string): void {
  const col = allColumns.value.find(c => c.id === columnId);
  if (col) generation.openRunDialog(col);
}

const activeCellIssueMessage = computed(() => {
  const active = selectionState.value.active;
  if (!active) return null;
  return getCellIssue(active.rowIndex, active.rowId, active.columnId)?.message ?? null;
});

const statusBanner = computed(() => {
  const resolvedStructure = imageUploadNotice.value
    ? { text: imageUploadNotice.value, isError: true }
    : statistics.notice.value
      ? { text: statistics.notice.value, isError: true }
      : rowSelection.noticeMessage.value
        ? { text: rowSelection.noticeMessage.value, isError: false }
        : structureOps.noticeMessage.value
          ? { text: structureOps.noticeMessage.value, isError: structureOps.noticeIsError.value }
          : null;
  return resolveGridStatusBanner({
    translate: props.translate,
    copyState: copyController.state.value,
    cancelCopy: copyController.cancelCopy,
    dismissCopyError: copyController.dismissError,
    pasteState: pasteAndFill.state.value,
    clearPasteIssues: pasteAndFill.clearIssues,
    activeCellIssueMessage: activeCellIssueMessage.value,
    structureNotice: resolvedStructure?.text ?? null,
    structureNoticeIsError: resolvedStructure?.isError,
    clearStructureNotice: () => {
      clearImageUploadNotice();
      statistics.clearNotice();
      rowSelection.clearNotice();
      structureOps.clearNotice();
    },
    editTransientError: editController.transientError.value,
    clearEditTransientError: editController.clearTransientError,
    columnNotice: columnMenu.notice.value,
    clearColumnNotice: columnMenu.clearNotice,
    undoNotice: undoHistory.notice.value,
    undoNoticeIsError: undoHistory.noticeIsError.value,
    clearUndoNotice: undoHistory.clearNotice,
    deletePrompt: undoHistory.deletePrompt.value,
    undoDeletePrompt: () => void undoHistory.undoDeletePrompt(),
    clearDeletePrompt: undoHistory.clearDeletePrompt,
  });
});

const activeEditErrorMessage = computed(() => {
  const raw = editController.session.value?.errorMessage;
  return raw ? resolveGridText(props.translate, raw) : null;
});

function formatPlainCell(
  record: BaseWindowRow | undefined,
  column: BaseGridColumn,
  registration: GridCellEditorRegistration,
  pendingPlaceholder: string
): string {
  if (!record) return pendingPlaceholder;
  return registration.formatDisplay(record.cells[column.id], {
    column,
    presentationText: record.presentation?.[column.id]?.text,
    translate: props.translate,
  });
}

function isRichCellDisplay(registration: GridCellEditorRegistration): boolean {
  const kind = registration.displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
}

function isInlineEditingCell(rowId: string | undefined, columnId: string): boolean {
  const session = editController.session.value;
  return Boolean(
    session &&
      session.interactionMode === 'inline-text' &&
      rowId &&
      session.rowId === rowId &&
      session.columnId === columnId
  );
}

function isRowEditing(rowId: string | undefined): boolean {
  const session = editController.session.value;
  return Boolean(session && rowId && session.rowId === rowId);
}

function isRowActive(rowIndex: number): boolean {
  return selectionState.value.active?.rowIndex === rowIndex;
}

function isRowTaskActionsVisible(rowIndex: number): boolean {
  if (hoveredRowIndex.value === rowIndex || isRowActive(rowIndex)) return true;
  const bounds = selectionBounds.value;
  return Boolean(bounds && rowIndex >= bounds.startRow && rowIndex <= bounds.endRow);
}

function getRowDropSide(rowIndex: number): 'before' | 'after' | undefined {
  const drag = structureOps.rowDrag.value;
  if (!drag || drag.targetRowIndex !== rowIndex || drag.draggedRowIndex === rowIndex) {
    return undefined;
  }
  return drag.placement;
}

function isEditorUpward(physicalTop: number): boolean {
  return shouldOpenMultilineEditorUpward({
    cellPhysicalTop: physicalTop,
    physicalScrollTop: physicalScrollTop.value,
    viewportHeight: viewportHeight.value,
    rowHeight: props.rowHeight,
    maxEditorHeight: maxEditorHeight.value,
  });
}

function handleOpenRowDetail(rowIndex: number, rowId: string): void {
  ensureRowActiveForDetail(rowIndex);
  emit('openRowDetail', rowId);
}

const openRowMenu = shallowRef<GridOpenRowMenu | null>(null);

function resolveMenuDeleteRowCount(rowIndex: number): number {
  const bounds = selectionBounds.value;
  if (bounds && bounds.rowCount > 1 && rowIndex >= bounds.startRow && rowIndex <= bounds.endRow) {
    return bounds.rowCount;
  }
  return 1;
}

function openRowActionMenu(
  rowIndex: number,
  record: BaseWindowRow | undefined,
  anchorEl: HTMLElement | null,
  point: { readonly x: number; readonly y: number } | null
): void {
  if (!record) return;
  columnMenu.closeMenu();
  if (anchorEl && openRowMenu.value?.rowId === record.rowId && openRowMenu.value.anchorEl === anchorEl) {
    openRowMenu.value = null;
    return;
  }
  selectRowForMenu(rowIndex, record.rowId);
  openRowMenu.value = {
    rowIndex,
    rowId: record.rowId,
    anchorEl,
    point,
    deleteRowCount: resolveMenuDeleteRowCount(rowIndex),
  };
}

function handleRowHandleClick(
  rowIndex: number,
  record: BaseWindowRow,
  anchorEl: HTMLElement | null
): void {
  if (consumePointerHandledRowHandle(anchorEl)) return;
  openRowActionMenu(rowIndex, record, anchorEl, null);
}

function closeRowMenu(): void {
  openRowMenu.value = null;
}

function handleBodyContextMenu(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.closest('input, textarea, [contenteditable="true"]')) return;
  const rowEl = target.closest<HTMLElement>('.base-grid__row[data-row-index]');
  if (!rowEl) return;
  const rawIdx = rowEl.getAttribute('data-row-index');
  if (rawIdx === null) return;
  const rowIndex = Number(rawIdx);
  if (!Number.isSafeInteger(rowIndex)) return;
  const item = renderedRows.value.find(
    entry => entry.kind === 'data' && entry.slot.index === rowIndex
  );
  if (!item || item.kind !== 'data' || !item.record) return;
  event.preventDefault();
  openRowActionMenu(rowIndex, item.record, null, { x: event.clientX, y: event.clientY });
}

function restoreGridFocusAfterRowMenu(): void {
  void nextTick(() => {
    exposed.focusActiveCell();
  });
}

function handleRowMenuAction(action: GridRowMenuActionId): void {
  const menu = openRowMenu.value;
  openRowMenu.value = null;
  if (!menu) return;
  if (action === 'openDetail') {
    handleOpenRowDetail(menu.rowIndex, menu.rowId);
    return;
  }
  if (action === 'duplicate') {
    void structureOps.duplicateRowAt(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
    return;
  }
  if (action === 'insertBelow') {
    void structureOps.insertRowBelowIndex(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
    return;
  }
  if (action === 'delete') {
    void structureOps.deleteRowAt(menu.rowIndex).finally(restoreGridFocusAfterRowMenu);
  }
}

const internalAddPopover = shallowRef<{
  readonly anchorEl: HTMLElement;
  readonly placement: BaseGridNewColumnPlacement | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly similarName: string | null;
} | null>(null);

const effectiveInsertIndicator = computed(() => {
  if (props.insertIndicator) return props.insertIndicator;
  const placement = internalAddPopover.value?.placement;
  return placement ? { columnId: placement.anchorColumnId, side: placement.side } : null;
});

const effectiveAddColumnActive = computed(
  () =>
    props.addColumnActive ||
    Boolean(internalAddPopover.value && !internalAddPopover.value.placement)
);

function requestAddOrInsertColumn(request: BaseGridAddColumnRequest): void {
  const hasHostListener = Boolean(currentInstance?.vnode.props?.onAddColumn);
  if (hasHostListener) {
    emit('addColumn', request);
    return;
  }
  if (!columnMenu.hasColumnOperations.value) return;
  if (
    internalAddPopover.value &&
    internalAddPopover.value.anchorEl === request.anchorEl &&
    internalAddPopover.value.placement?.anchorColumnId === request.placement?.anchorColumnId &&
    internalAddPopover.value.placement?.side === request.placement?.side
  ) {
    internalAddPopover.value = null;
    return;
  }
  internalAddPopover.value = {
    anchorEl: request.anchorEl,
    placement: request.placement ?? null,
    busy: false,
    error: null,
    similarName: null,
  };
}

function handleHeaderAddColumn(anchorEl: HTMLElement): void {
  requestAddOrInsertColumn({ anchorEl, fromHeader: true });
}

function closeInternalAddPopover(): void {
  internalAddPopover.value = null;
}

async function submitInternalAddPopover(payload: BaseGridNewColumnSubmitPayload): Promise<void> {
  const current = internalAddPopover.value;
  const ops = props.table.source.columnOperations;
  if (!current || !ops || current.busy) return;
  internalAddPopover.value = { ...current, busy: true, error: null };
  try {
    const target = structureOps.currentLayoutTarget();
    const receipt = await ops.apply({
      kind: 'create',
      containerId: props.table.containerId,
      viewId: target.viewId,
      expectedLayoutRevision: target.expectedLayoutRevision,
      name: payload.name,
      type: payload.type,
      ...(payload.options ? { options: payload.options } : {}),
      ...(payload.targetTableId === 'project:documents'
        ? { targetDocuments: true }
        : payload.targetTableId
          ? { targetTableId: payload.targetTableId }
          : {}),
      ...(payload.placement ? { placement: payload.placement } : {}),
      ...(payload.allowSimilar ? { allowSimilar: true } : {}),
    });
    if (!receipt.ok) {
      internalAddPopover.value = {
        ...current,
        busy: false,
        error: resolveGridText(props.translate, receipt.message),
        similarName: receipt.code === 'similar_name' ? payload.name : null,
      };
      return;
    }
    structureOps.updateLayoutRevision(receipt.result.revision);
    undoHistory.recordStep({
      kind: 'columnCreate',
      columnId: receipt.result.columnId,
      columnLabel: payload.name,
    });
    internalAddPopover.value = null;
  } catch (error) {
    internalAddPopover.value = {
      ...current,
      busy: false,
      error:
        error instanceof Error
          ? resolveGridText(props.translate, error.message)
          : tGrid('base.grid.column.operationsUnavailable'),
      similarName: null,
    };
  }
}

function handleViewportScroll(): void {
  if (openRowMenu.value) openRowMenu.value = null;
  onViewportScroll();
}

onDeactivated(() => {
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
      :status-banner="statusBanner"
      :generation-batch="generation.activeBannerBatch.value"
      :generation-batches="generation.bannerBatches.value"
      :task-notice="tasks.taskNotice.value"
      :translate="translate"
      @stop-generation="generation.stopBatch"
      @retry-generation-failed="generation.retryFailed"
      @continue-generation-remaining="generation.continueRemaining"
      @open-generation-rollout="openGenerationRolloutById"
      @open-model-settings="emit('openModelSettings', $event)"
      @dismiss-generation="generation.dismissBatch"
      @clear-task-notice="tasks.clearNotice"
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

      <div
        class="base-grid__body"
        role="rowgroup"
        :style="{
          height: `${geometry.physicalTotalHeight - geometry.bottomInset}px`,
          width: `${horizontalMetrics.totalContentWidth}px`,
        }"
        @mousedown="onBodyMouseDown"
        @mousedown.left.self="dismissCellSelection"
        @dblclick="onBodyDoubleClick"
        @contextmenu="handleBodyContextMenu"
        @mousemove="onBodyMouseMove"
        @mouseleave="onBodyMouseLeave"
        @dragover="onBodyDragOver"
        @dragleave="onBodyDragLeave"
        @drop="onBodyDrop"
      >
        <template v-for="item in renderedRows" :key="item.slot.index">
          <BaseGridGroupRow
            v-if="item.kind === 'group-header'"
            :section="item.section"
            :group-column="activeGroupColumn"
            :date-unit="groupDateUnit"
            :can-add-row="canAddRowInGroup(item.section)"
            :adding-row="addingGroupKeyId === item.section.keyId"
            :flat-row-index="item.slot.index"
            :row-height="item.slot.height"
            :content-width="horizontalMetrics.totalContentWidth"
            :physical-top="item.slot.physicalTop"
            :translate="translate"
            @toggle="grouping.toggleGroupCollapsed"
            @add-row="section => void createRowInGroup(section)"
          />
          <div
            v-else
            class="base-grid__row"
            :class="{
              'base-grid__row--editing': isRowEditing(item.record?.rowId),
              'base-grid__row--has-fill-handle':
                !editController.session.value && selectionBounds?.endRow === item.slot.index,
              'base-grid__row--dragging': structureOps.rowDrag.value?.draggedRowIndex === item.slot.index,
              'base-grid__row--checked': rowSelection.isChecked(item.record?.rowId),
              'base-grid__row--detail-open': Boolean(
                props.activeDetailRowId && item.record?.rowId === props.activeDetailRowId
              ),
            }"
            role="row"
            :aria-rowindex="item.slot.index + 2"
            :data-row-index="item.slot.index"
            :data-row-id="item.record?.rowId"
            :data-active-row="
              selectionState.active?.rowIndex === item.slot.index ? 'true' : undefined
            "
            :data-row-drop="getRowDropSide(item.slot.index)"
            :data-detail-open="
              props.activeDetailRowId && item.record?.rowId === props.activeDetailRowId
                ? 'true'
                : undefined
            "
            :data-find-match="gridFind.state.value.activeFlatRowIndex === item.slot.index ? 'true' : undefined"
            :style="{
              height: `${props.rowHeight}px`,
              width: `${horizontalMetrics.totalContentWidth}px`,
              transform: `translateY(${item.slot.physicalTop}px)`,
            }"
            @mousedown.left.self="dismissCellSelection"
          >
          <BaseGridRowNumberCell
            v-if="columnSplit.rowNumberColumnWidth > 0"
            :row-index="item.slot.index"
            :row-number="item.rowNumber"
            :record="item.record"
            :width="columnSplit.rowNumberColumnWidth"
            :is-row-checked="rowSelection.isChecked(item.record?.rowId)"
            :is-editing="isRowEditing(item.record?.rowId)"
            :has-row-reorder-port="hasRowReorderPort"
            :row-reorder-allowed="rowReorderCheck.allowed"
            :is-menu-open="Boolean(item.record && openRowMenu?.rowId === item.record.rowId)"
            :translate="translate"
            @toggle-row-select="(rowIdx, rowId, shift) => void rowSelection.toggleRow(rowIdx, rowId, shift)"
            @handle-click="handleRowHandleClick"
          />

          <BaseGridFrozenLeftCell
            v-for="frozenEntry in frozenLeftEntries"
            :key="frozenEntry.column.id"
            :row-index="item.slot.index"
            :col-index="frozenEntry.columnIndex"
            :is-title-column="frozenEntry.isTitleColumn"
            :is-last-frozen="frozenEntry.isLastFrozen"
            :record="item.record"
            :column="frozenEntry.column"
            :registration="frozenEntry.registration"
            :width="frozenEntry.column.width"
            :sticky-left="frozenEntry.stickyLeft"
            :row-height="props.rowHeight"
            :max-editor-height="maxEditorHeight"
            :open-upward="isEditorUpward(item.slot.physicalTop)"
            :table="props.table"
            :edit-session="editController.session.value"
            :is-editing="isInlineEditingCell(item.record?.rowId, frozenEntry.column.id)"
            :active-edit-error-message="activeEditErrorMessage"
            :show-expand-button="
              frozenEntry.isTitleColumn &&
              shouldShowRowExpandButton(item.slot.index, item.record?.rowId)
            "
            :is-active="
              isGridCellActive(item.slot.index, item.record?.rowId ?? null, frozenEntry.column.id)
            "
            :is-selected="
              isGridCellSelected(
                item.slot.index,
                item.record?.rowId ?? null,
                frozenEntry.column.id,
                frozenEntry.columnIndex
              )
            "
            :is-row-checked="rowSelection.isChecked(item.record?.rowId)"
            :selection-bounds="selectionBounds"
            :fill-preview-bounds="fillPreviewBounds"
            :is-fill-preview="isCellInFillPreview(item.slot.index, frozenEntry.columnIndex)"
            :is-image-drop-target="isCellImageDropTarget(item.slot.index, frozenEntry.column.id)"
            :show-fill-handle="isFillHandleCell(item.slot.index, frozenEntry.columnIndex)"
            :issue-message="
              getCellIssue(item.slot.index, item.record?.rowId ?? null, frozenEntry.column.id)
                ?.message ?? null
            "
            :plain-text="
              formatPlainCell(
                item.record,
                frozenEntry.column,
                frozenEntry.registration,
                frozenEntry.isTitleColumn ? '…' : ''
              )
            "
            :is-rich-display="isRichCellDisplay(frozenEntry.registration)"
            :generation-badge="
              getVisibleGenerationBadge(item.slot.index, frozenEntry.column, item.record)
            "
            :has-generation-port="generation.hasGenerationPort.value"
            :is-generation-column-active="isGenerationColumnActive(frozenEntry.column.id)"
            :is-hovered-or-active="isCellHoveredOrActive(item.slot.index, frozenEntry.column.id)"
            :insert-indicator-side="
              effectiveInsertIndicator?.columnId === frozenEntry.column.id
                ? effectiveInsertIndicator.side
                : null
            "
            :translate="translate"
            @update:draft="editController.setDraft"
            @commit="handleEditorCommit"
            @cancel="handleEditorCancel"
            @resolve-conflict-use-mine="handleConflictUseMine"
            @resolve-conflict-use-latest="handleConflictUseLatest"
            @blur-outside="handleEditorBlurOutside"
            @open-row-detail="handleOpenRowDetail"
            @fill-handle-mouse-down="onFillHandleMouseDown"
            @retry-generation="(colId, rowId) => generation.retryFailed(colId, [rowId])"
            @regenerate-cell="(colId, rowId) => generation.regenerateCell(colId, rowId)"
            @open-model-settings="emit('openModelSettings', $event)"
          />

          <BaseGridVirtualTrack
            :row-index="item.slot.index"
            :record="item.record"
            :virtual-columns="virtualColumns"
            :scrollable-total-width="columnSplit.scrollableTotalWidth"
            :row-height="props.rowHeight"
            :max-editor-height="maxEditorHeight"
            :open-upward="isEditorUpward(item.slot.physicalTop)"
            :table="props.table"
            :edit-session="editController.session.value"
            :active-edit-error-message="activeEditErrorMessage"
            :has-generation-port="generation.hasGenerationPort.value"
            :translate="translate"
            :is-inline-editing-cell="isInlineEditingCell"
            :is-grid-cell-active="isGridCellActive"
            :is-grid-cell-selected="isGridCellSelected"
            :selection-bounds="selectionBounds"
            :fill-preview-bounds="fillPreviewBounds"
            :is-cell-in-fill-preview="isCellInFillPreview"
            :is-cell-image-drop-target="isCellImageDropTarget"
            :is-fill-handle-cell="isFillHandleCell"
            :get-cell-issue="getCellIssue"
            :format-plain-cell="formatPlainCell"
            :is-rich-cell-display="isRichCellDisplay"
            :get-visible-generation-badge="getVisibleGenerationBadge"
            :is-generation-column-active="isGenerationColumnActive"
            :is-cell-hovered-or-active="isCellHoveredOrActive"
            :insert-indicator="effectiveInsertIndicator"
            @update:draft="editController.setDraft"
            @commit="handleEditorCommit"
            @cancel="handleEditorCancel"
            @resolve-conflict-use-mine="handleConflictUseMine"
            @resolve-conflict-use-latest="handleConflictUseLatest"
            @blur-outside="handleEditorBlurOutside"
            @fill-handle-mouse-down="onFillHandleMouseDown"
            @retry-generation="(colId, rowId) => generation.retryFailed(colId, [rowId])"
            @regenerate-cell="(colId, rowId) => generation.regenerateCell(colId, rowId)"
            @open-model-settings="emit('openModelSettings', $event)"
          />

          <BaseGridRowActionCell
            v-if="tasks.hasTaskPort.value && columnSplit.taskColumnWidth > 0"
            :col-index="resolvedColumns.length + 1"
            :add-column-width="columnSplit.addColumnWidth"
            :task-column-width="columnSplit.taskColumnWidth"
            :is-sticky="columnSplit.isActionColumnSticky"
            :record="item.record"
            :has-task-port="tasks.hasTaskPort.value"
            :task-state="item.record ? tasks.getRowState(item.record) : null"
            :task-busy="Boolean(item.record && tasks.busyRowId.value === item.record.rowId)"
            :show-task-actions="isRowTaskActionsVisible(item.slot.index)"
            :translate="translate"
            @task-action="
              (kind, anchorEl) => item.record && tasks.requestHumanAction(item.record, kind, anchorEl)
            "
          />
          </div>
        </template>
      </div>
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
      :total-record-count="totalRecordCount"
      :selected-statistics="statistics.selectedMap.value"
      :snapshot="statistics.snapshot.value"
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
      :hidden-columns="hiddenColumns"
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
      :translate="translate"
      @close="closeInternalAddPopover"
      @submit="payload => void submitInternalAddPopover(payload)"
    />
  </section>
</template>
