<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { clamp } from '@linnya/foundation';
import { useVirtualizer } from '@tanstack/vue-virtual';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
} from 'vue';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';
import {
  BASE_GRID_DEFAULT_COLUMN_WIDTH,
  BASE_GRID_HEADER_HEIGHT,
  type BaseGridColumn,
  type BaseGridRowHeight,
  type BaseGridScrollMetrics,
  type BaseGridTableSource,
  type BaseGridVisibleRowRange,
} from '../definitions/gridTypes';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  isDirectTypeStartKey,
  isImeStartKey,
  resolveCellEditorRegistration,
  type GridEditCommitReason,
} from '../functions/cellEditors';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  DEFAULT_COLUMN_OVERSCAN,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  computeScrollLeftToRevealColumn,
  splitGridColumns,
  type HorizontalScrollMetrics,
} from '../functions/columnLayout';
import {
  createEmptySelectionState,
  extendSelectionTo,
  getSelectionBounds,
  hydrateSelectionRowIds,
  isCellActive,
  isCellSelected,
  moveSelectionByKeyboard,
  reconcileSelectionAfterLocate,
  selectSingleCell,
  type GridCellAddress,
  type GridSelectionState,
} from '../functions/gridSelection';
import {
  DEFAULT_ROW_OVERSCAN,
  applyWheelLogicalDelta,
  computeArithmeticRowWindow,
  computeRowScrollGeometry,
  computeScrollTopToRevealRow,
  logicalToPhysicalScrollTop,
  normalizeWheelDeltaY,
  reconcileNativeScrollTop,
  stepRowIndexByKeyboard,
  type RowKeyboardStepAction,
} from '../functions/rowPositionMapping';
import { measureRuntimeMaxPhysicalBodyHeight } from '../orchestration/measureRuntimeScrollCap';
import { useGridEditController } from '../orchestration/useGridEditController';
import { useRowWindowController } from '../orchestration/useRowWindowController';
import BaseGridCellEditor from './BaseGridCellEditor.vue';

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns?: readonly BaseGridColumn[];
    editorRegistry?: GridCellEditorRegistry;
    rowHeight?: BaseGridRowHeight;
    prefetchEnabled?: boolean;
    emptyText?: string;
    ariaLabel?: string;
  }>(),
  {
    columns: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    rowHeight: 36,
    prefetchEnabled: true,
    emptyText: '还没有列',
    ariaLabel: '多维表格',
  }
);

const viewportRef = shallowRef<HTMLDivElement | null>(null);
const viewportHeight = shallowRef(0);
const viewportWidth = shallowRef(0);
const maxPhysicalBodyHeight = shallowRef(15_000_000);
const logicalScrollTop = shallowRef(0);
const physicalScrollTop = shallowRef(0);
const scrollLeft = shallowRef(0);
const selectionState = shallowRef<GridSelectionState>(createEmptySelectionState());

// 记下最近一次程序写回的物理 scrollTop，避免原生 scroll 回调按比例反算覆盖近处滚轮的精确行位置。
let lastSyncedPhysicalScrollTop = 0;
let locateGeneration = 0;
let hadGridFocus = false;
let resizeObserver: ResizeObserver | null = null;

const resolvedColumns = computed<readonly BaseGridColumn[]>(() => {
  if (props.columns && props.columns.length > 0) return props.columns;
  return props.table.columnIds.map((id, index) => ({
    id,
    label: id,
    type: index > 0 && index % 2 === 1 ? 'number' : 'text',
    width: BASE_GRID_DEFAULT_COLUMN_WIDTH,
  }));
});

const editorRegistryRef = computed(() => props.editorRegistry);

const columnRegistrations = computed<ReadonlyMap<string, GridCellEditorRegistration>>(() => {
  const map = new Map<string, GridCellEditorRegistration>();
  for (const column of resolvedColumns.value) {
    map.set(column.id, resolveCellEditorRegistration(editorRegistryRef.value, column.type));
  }
  return map;
});

const columnIndexById = computed<ReadonlyMap<string, number>>(() => {
  const map = new Map<string, number>();
  resolvedColumns.value.forEach((column, index) => {
    map.set(column.id, index);
  });
  return map;
});

const columnById = computed<ReadonlyMap<string, BaseGridColumn>>(() => {
  const map = new Map<string, BaseGridColumn>();
  for (const column of resolvedColumns.value) {
    map.set(column.id, column);
  }
  return map;
});

const allColumnIds = computed<readonly string[]>(() => resolvedColumns.value.map(col => col.id));

const columnSplit = computed(() =>
  splitGridColumns(resolvedColumns.value, BASE_GRID_ACTION_COLUMN_WIDTH)
);

const columnVirtualizer = useVirtualizer(
  computed(() => ({
    horizontal: true,
    count: columnSplit.value.scrollableColumns.length,
    getScrollElement: () => viewportRef.value,
    estimateSize: (index: number) =>
      columnSplit.value.scrollableColumns[index]?.width ?? BASE_GRID_DEFAULT_COLUMN_WIDTH,
    overscan: DEFAULT_COLUMN_OVERSCAN,
    paddingStart: columnSplit.value.frozenLeftWidth,
    paddingEnd: columnSplit.value.actionColumnWidth,
  }))
);

const frozenLeftRegistration = computed<GridCellEditorRegistration | null>(() => {
  const column = columnSplit.value.frozenLeftColumn;
  if (!column) return null;
  return getColumnRegistration(column);
});

const virtualColumns = computed(() => {
  const split = columnSplit.value;
  return columnVirtualizer.value.getVirtualItems().map(item => {
    const column = split.scrollableColumns[item.index];
    const registration = getColumnRegistration(column);
    return {
      virtual: item,
      column,
      registration,
      columnIndex: item.index + 1,
      offsetInTrack: item.start - split.frozenLeftWidth,
      readonly: !registration.editable || Boolean(column.readonly),
    };
  });
});

const horizontalMetrics = computed<HorizontalScrollMetrics>(() =>
  computeHorizontalScrollMetrics({
    frozenLeftWidth: columnSplit.value.frozenLeftWidth,
    scrollableTotalWidth: columnSplit.value.scrollableTotalWidth,
    actionColumnWidth: columnSplit.value.actionColumnWidth,
    viewportWidth: viewportWidth.value,
    scrollLeft: scrollLeft.value,
  })
);

const projectedColumnIds = computed<readonly string[]>(() => {
  const split = columnSplit.value;
  const virtualIndices = virtualColumns.value.map(entry => entry.virtual.index);
  if (virtualIndices.length === 0 && split.scrollableColumns.length > 0) {
    const fallbackCount = Math.min(split.scrollableColumns.length, 10);
    return collectProjectedColumnIds(
      split.frozenLeftColumn,
      split.scrollableColumns,
      Array.from({ length: fallbackCount }, (_, index) => index)
    );
  }
  return collectProjectedColumnIds(split.frozenLeftColumn, split.scrollableColumns, virtualIndices);
});

const projectedColumnSignature = computed(() => projectedColumnIds.value.join('\u0000'));

const visibleColumnIds = computed<readonly string[]>(() =>
  collectVisibleColumnIds(
    columnSplit.value.frozenLeftColumn,
    columnSplit.value.scrollableColumns,
    columnSplit.value.frozenLeftWidth,
    columnSplit.value.actionColumnWidth,
    viewportWidth.value,
    scrollLeft.value
  )
);

const sourceRef = computed(() => props.table.source);
const containerIdRef = computed(() => props.table.containerId);
const sortsRef = computed(() => props.table.sorts ?? []);
const prefetchEnabledRef = computed(() => props.prefetchEnabled);

const windowController = useRowWindowController({
  source: sourceRef,
  containerId: containerIdRef,
  sorts: sortsRef,
  prefetchEnabled: prefetchEnabledRef,
});

const editController = useGridEditController({
  source: sourceRef,
  containerId: containerIdRef,
  registry: editorRegistryRef,
  getRow: rowIndex => windowController.getRow(rowIndex),
  applyConfirmedWrite: (rowId, columnId, value, version) => {
    windowController.applyConfirmedCellWrite(rowId, columnId, value, version);
  },
});

const geometry = computed(() =>
  computeRowScrollGeometry({
    rowCount: windowController.rowCount.value,
    rowHeight: props.rowHeight,
    viewportHeight: viewportHeight.value,
    maxPhysicalHeight: maxPhysicalBodyHeight.value,
  })
);

const rowWindow = computed(() =>
  computeArithmeticRowWindow(
    geometry.value,
    logicalScrollTop.value,
    physicalScrollTop.value,
    DEFAULT_ROW_OVERSCAN
  )
);

const selectionBounds = computed(() =>
  getSelectionBounds(selectionState.value, allColumnIds.value)
);

const renderedRows = computed(() => {
  void windowController.revision.value;
  return rowWindow.value.items.map(slot => ({
    slot,
    record: windowController.getRow(slot.index),
  }));
});

const isActiveCellMounted = computed(() => {
  const active = selectionState.value.active;
  if (!active) return false;
  const { renderFirst, renderLast } = rowWindow.value;
  if (active.rowIndex < renderFirst || active.rowIndex > renderLast) return false;
  if (columnSplit.value.frozenLeftColumn?.id === active.columnId) return true;
  return virtualColumns.value.some(entry => entry.column.id === active.columnId);
});

function resolveRowIdAt(rowIndex: number): string | null {
  return windowController.getRow(rowIndex)?.rowId ?? null;
}

function getColumnRegistration(column: BaseGridColumn): GridCellEditorRegistration {
  return (
    columnRegistrations.value.get(column.id) ??
    resolveCellEditorRegistration(editorRegistryRef.value, column.type)
  );
}

function requestCurrentWindow(): void {
  const { visibleFirst, visibleLast, renderFirst, renderLast } = rowWindow.value;
  if (renderLast >= renderFirst) {
    windowController.syncViewport({
      visibleFirst,
      visibleLast,
      renderFirst,
      renderLast,
      columnIds: projectedColumnIds.value,
    });
  }
}

watch(
  [
    () => rowWindow.value.visibleFirst,
    () => rowWindow.value.visibleLast,
    () => rowWindow.value.renderFirst,
    () => rowWindow.value.renderLast,
    projectedColumnSignature,
    () => windowController.rowCount.value,
  ],
  requestCurrentWindow,
  { immediate: true }
);

watch(
  [() => windowController.revision.value, () => windowController.rowCount.value],
  () => {
    const current = selectionState.value;
    if (!current.active && windowController.rowCount.value > 0 && allColumnIds.value.length > 0) {
      selectionState.value = selectSingleCell({
        rowId: resolveRowIdAt(0),
        columnId: allColumnIds.value[0],
        rowIndex: 0,
        columnIndex: 0,
      });
      return;
    }
    const hydrated = hydrateSelectionRowIds(current, resolveRowIdAt);
    if (hydrated !== current) {
      selectionState.value = hydrated;
    }
  },
  { immediate: true }
);

watch(prefetchEnabledRef, enabled => {
  windowController.setPrefetchEnabled(enabled);
});

async function relocateSelectionByStableIds(): Promise<void> {
  const current = selectionState.value;
  const rowIds = new Set<string>();
  if (current.active?.rowId) rowIds.add(current.active.rowId);
  if (current.anchor?.rowId) rowIds.add(current.anchor.rowId);
  if (current.focus?.rowId) rowIds.add(current.focus.rowId);
  if (rowIds.size === 0) return;

  const myGeneration = ++locateGeneration;
  const query = { containerId: containerIdRef.value, sorts: sortsRef.value };
  const entries = await Promise.all(
    Array.from(rowIds, async rowId => [rowId, await sourceRef.value.locate(query, rowId)] as const)
  );
  if (myGeneration !== locateGeneration) return;

  selectionState.value = reconcileSelectionAfterLocate(
    selectionState.value,
    new Map(entries),
    windowController.rowCount.value,
    allColumnIds.value
  );
}

watch(
  [sourceRef, containerIdRef],
  () => {
    locateGeneration += 1;
    editController.cancelEdit();
    logicalScrollTop.value = 0;
    physicalScrollTop.value = 0;
    scrollLeft.value = 0;
    lastSyncedPhysicalScrollTop = 0;
    selectionState.value = createEmptySelectionState();
    if (viewportRef.value) {
      viewportRef.value.scrollTop = 0;
      viewportRef.value.scrollLeft = 0;
    }
    windowController.reset();
  }
);

watch(sortsRef, () => {
  windowController.reset();
  void relocateSelectionByStableIds();
});

watch(isActiveCellMounted, mounted => {
  const viewport = viewportRef.value;
  if (!viewport || !hadGridFocus) return;
  if (!mounted) {
    if (!viewport.contains(document.activeElement) || document.activeElement === viewport) {
      viewport.focus({ preventScroll: true });
    }
    return;
  }
  if (!editController.session.value) {
    void focusActiveCellDom();
  }
});

function syncViewportSize(): void {
  const el = viewportRef.value;
  if (!el) return;
  viewportHeight.value = Math.max(0, el.clientHeight - BASE_GRID_HEADER_HEIGHT);
  viewportWidth.value = el.clientWidth;
  columnVirtualizer.value.measure();
}

function applyLogicalScrollTop(nextLogical: number): void {
  const el = viewportRef.value;
  const currentGeometry = geometry.value;
  const clampedLogical = clamp(nextLogical, 0, currentGeometry.logicalMaxScrollTop);
  logicalScrollTop.value = clampedLogical;

  const targetPhysical = logicalToPhysicalScrollTop(currentGeometry, clampedLogical);
  if (el) {
    el.scrollTop = targetPhysical;
    const actualPhysical = el.scrollTop;
    lastSyncedPhysicalScrollTop = actualPhysical;
    physicalScrollTop.value = actualPhysical;
  } else {
    lastSyncedPhysicalScrollTop = targetPhysical;
    physicalScrollTop.value = targetPhysical;
  }
}

function applyScrollLeft(nextScrollLeft: number): void {
  const el = viewportRef.value;
  const clamped = clamp(nextScrollLeft, 0, horizontalMetrics.value.maxScrollLeft);
  if (el) {
    el.scrollLeft = clamped;
    scrollLeft.value = el.scrollLeft;
  } else {
    scrollLeft.value = clamped;
  }
}

function revealCell(rowIndex: number | null, columnIndex: number | null): void {
  if (rowIndex !== null) {
    const nextLogical = computeScrollTopToRevealRow(geometry.value, logicalScrollTop.value, rowIndex);
    applyLogicalScrollTop(nextLogical);
  }
  if (columnIndex !== null) {
    const nextLeft = computeScrollLeftToRevealColumn({
      columnIndex,
      columns: resolvedColumns.value,
      frozenLeftWidth: columnSplit.value.frozenLeftWidth,
      actionColumnWidth: columnSplit.value.actionColumnWidth,
      viewportWidth: viewportWidth.value,
      currentScrollLeft: scrollLeft.value,
      maxScrollLeft: horizontalMetrics.value.maxScrollLeft,
    });
    if (nextLeft !== scrollLeft.value) {
      applyScrollLeft(nextLeft);
    }
  }
}

async function focusActiveCellDom(): Promise<void> {
  await nextTick();
  const viewport = viewportRef.value;
  const active = selectionState.value.active;
  if (!viewport || !active) return;

  const selector = `.base-grid__cell[data-row-index="${active.rowIndex}"][data-column-id="${CSS.escape(active.columnId)}"]`;
  const cellEl = viewport.querySelector<HTMLElement>(selector);
  if (cellEl) {
    cellEl.focus({ preventScroll: true });
    return;
  }
  viewport.focus({ preventScroll: true });
}

function onViewportFocusIn(): void {
  hadGridFocus = true;
}

function onViewportFocusOut(event: FocusEvent): void {
  const viewport = viewportRef.value;
  const nextTarget = event.relatedTarget;
  if (viewport && nextTarget instanceof Node && viewport.contains(nextTarget)) {
    return;
  }
  if (nextTarget === null && !isActiveCellMounted.value && viewport) {
    viewport.focus({ preventScroll: true });
    return;
  }
  hadGridFocus = false;
}

function onViewportScroll(): void {
  const el = viewportRef.value;
  if (!el) return;
  scrollLeft.value = el.scrollLeft;

  const reconciled = reconcileNativeScrollTop({
    geometry: geometry.value,
    currentLogicalScrollTop: logicalScrollTop.value,
    lastSyncedPhysicalScrollTop,
    actualPhysicalScrollTop: el.scrollTop,
  });
  logicalScrollTop.value = reconciled.logicalScrollTop;
  physicalScrollTop.value = reconciled.physicalScrollTop;
  if (reconciled.syncedFromNative) {
    lastSyncedPhysicalScrollTop = reconciled.physicalScrollTop;
  }
}

function onViewportWheel(event: WheelEvent): void {
  const currentGeometry = geometry.value;
  if (!currentGeometry.isScaled) return;
  if (event.ctrlKey || event.deltaY === 0) return;

  const el = viewportRef.value;
  if (!el) return;
  const deltaY = normalizeWheelDeltaY(
    event.deltaY,
    event.deltaMode,
    currentGeometry.rowHeight,
    currentGeometry.viewportHeight
  );
  if (deltaY === 0) return;

  event.preventDefault();
  if (event.deltaX !== 0) {
    el.scrollLeft += event.deltaX;
    scrollLeft.value = el.scrollLeft;
  }
  const nextLogical = applyWheelLogicalDelta(currentGeometry, logicalScrollTop.value, deltaY);
  applyLogicalScrollTop(nextLogical);
}

function resolveCellTargetFromEvent(
  event: Event
): {
  readonly rowIndex: number;
  readonly rowId: string | null;
  readonly columnId: string;
  readonly columnIndex: number;
  readonly column: BaseGridColumn;
} | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const cellEl = target.closest<HTMLElement>('.base-grid__cell[data-column-id]');
  if (!cellEl) return null;

  const rowIndexRaw = cellEl.dataset.rowIndex;
  const columnId = cellEl.dataset.columnId;
  if (rowIndexRaw === undefined || !columnId) return null;
  const rowIndex = Number(rowIndexRaw);
  const columnIndex = columnIndexById.value.get(columnId);
  const column = columnById.value.get(columnId);
  if (!Number.isSafeInteger(rowIndex) || columnIndex === undefined || !column) return null;

  return {
    rowIndex,
    rowId: cellEl.dataset.rowId ?? resolveRowIdAt(rowIndex),
    columnId,
    columnIndex,
    column,
  };
}

/**
 * 表体统一事件委托：避免快滚时在数百个虚拟单元格上反复创建和销毁事件监听器。
 */
async function onBodyMouseDown(event: MouseEvent): Promise<void> {
  if (event.button !== 0) return;
  const hit = resolveCellTargetFromEvent(event);
  if (!hit) return;

  if (editController.session.value && !editController.isEditingCell(hit.rowId, hit.columnId)) {
    const committed = await editController.commitEdit();
    if (!committed) return;
  }

  const target: GridCellAddress = {
    rowId: hit.rowId,
    columnId: hit.columnId,
    rowIndex: hit.rowIndex,
    columnIndex: hit.columnIndex,
  };
  selectionState.value = event.shiftKey
    ? extendSelectionTo(selectionState.value, target)
    : selectSingleCell(target);
  hadGridFocus = true;
  if (!editController.isEditingCell(hit.rowId, hit.columnId)) {
    void focusActiveCellDom();
  }
}

function onBodyDoubleClick(event: MouseEvent): void {
  const hit = resolveCellTargetFromEvent(event);
  if (!hit) return;
  const target: GridCellAddress = {
    rowId: hit.rowId,
    columnId: hit.columnId,
    rowIndex: hit.rowIndex,
    columnIndex: hit.columnIndex,
  };
  selectionState.value = selectSingleCell(target);
  editController.startEdit({ rowIndex: hit.rowIndex, column: hit.column });
}

function startActiveCellEdit(initialText?: string): boolean {
  const active = selectionState.value.active;
  if (!active) return false;
  const column = resolvedColumns.value.find(item => item.id === active.columnId);
  if (!column) return false;
  revealCell(active.rowIndex, active.columnIndex);
  return editController.startEdit({
    rowIndex: active.rowIndex,
    column,
    initialText,
  });
}

async function handleEditorCommit(reason: GridEditCommitReason): Promise<void> {
  const committed = await editController.commitEdit();
  if (!committed) return;

  if (reason === 'enter' || reason === 'tab' || reason === 'shiftTab') {
    const key = reason === 'enter' ? 'ArrowDown' : 'Tab';
    const shiftKey = reason === 'shiftTab';
    const moved = moveSelectionByKeyboard({
      state: selectionState.value,
      key,
      shiftKey,
      primaryModKey: false,
      rowCount: windowController.rowCount.value,
      columnIds: allColumnIds.value,
      viewportHeight: geometry.value.viewportHeight,
      rowHeight: geometry.value.rowHeight,
      resolveRowId: resolveRowIdAt,
    });
    if (moved.handled) {
      selectionState.value = moved.state;
      revealCell(moved.revealRowIndex, moved.revealColumnIndex);
    }
    hadGridFocus = true;
    void focusActiveCellDom();
  }
}

function handleEditorCancel(): void {
  editController.cancelEdit();
  hadGridFocus = true;
  void focusActiveCellDom();
}

function handleEditorBlurOutside(event: FocusEvent): void {
  const viewport = viewportRef.value;
  const nextTarget = event.relatedTarget;
  // 失焦目标为空（如拖动表格自身滚动条）或仍在网格容器内时保持草稿不提交。
  if (nextTarget === null) return;
  if (viewport && nextTarget instanceof Node && viewport.contains(nextTarget)) return;
  void editController.commitEdit();
}

function onViewportKeydown(event: KeyboardEvent): void {
  if (windowController.rowCount.value <= 0 || allColumnIds.value.length === 0) return;

  // 编辑格滚出视口后，容器仍可响应 Escape 取消或 Enter 回到原格提交。
  const offscreenSession = editController.session.value;
  if (offscreenSession) {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleEditorCancel();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      revealCell(offscreenSession.rowIndex, selectionState.value.active?.columnIndex ?? 0);
      void handleEditorCommit('enter');
      return;
    }
  }

  if (event.key === 'Enter' || event.key === 'F2') {
    if (startActiveCellEdit()) {
      event.preventDefault();
    }
    return;
  }

  if (isImeStartKey({ isComposing: event.isComposing, key: event.key, keyCode: event.keyCode })) {
    startActiveCellEdit('');
    return;
  }

  if (
    isDirectTypeStartKey({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      isComposing: event.isComposing,
    })
  ) {
    if (startActiveCellEdit(event.key)) {
      event.preventDefault();
    }
    return;
  }

  const result = moveSelectionByKeyboard({
    state: selectionState.value,
    key: event.key,
    shiftKey: event.shiftKey,
    primaryModKey: event.metaKey || event.ctrlKey,
    rowCount: windowController.rowCount.value,
    columnIds: allColumnIds.value,
    viewportHeight: geometry.value.viewportHeight,
    rowHeight: geometry.value.rowHeight,
    resolveRowId: resolveRowIdAt,
  });
  if (!result.handled) return;

  event.preventDefault();
  selectionState.value = result.state;
  revealCell(result.revealRowIndex, result.revealColumnIndex);
  hadGridFocus = true;
  void focusActiveCellDom();
}

function stepRow(action: RowKeyboardStepAction): number {
  const count = windowController.rowCount.value;
  if (count <= 0 || allColumnIds.value.length === 0) return -1;
  const currentRow = selectionState.value.active?.rowIndex ?? 0;
  const currentColIdx = selectionState.value.active?.columnIndex ?? 0;
  const currentColId = allColumnIds.value[currentColIdx] ?? allColumnIds.value[0];
  const nextRow = stepRowIndexByKeyboard(
    currentRow,
    count,
    geometry.value.viewportHeight,
    geometry.value.rowHeight,
    action
  );
  selectionState.value = selectSingleCell({
    rowId: resolveRowIdAt(nextRow),
    columnId: currentColId,
    rowIndex: nextRow,
    columnIndex: currentColIdx,
  });
  revealCell(nextRow, currentColIdx);
  return nextRow;
}

function scrollToFraction(fraction: number): void {
  const clamped = clamp(fraction, 0, 1);
  applyLogicalScrollTop(clamped * geometry.value.logicalMaxScrollTop);
}

function scrollToRow(rowIndex: number): void {
  const count = windowController.rowCount.value;
  if (count <= 0) return;
  const target = clamp(Math.floor(rowIndex), 0, count - 1);
  const currentColIdx = selectionState.value.active?.columnIndex ?? 0;
  const currentColId = allColumnIds.value[currentColIdx] ?? allColumnIds.value[0];
  if (currentColId) {
    selectionState.value = selectSingleCell({
      rowId: resolveRowIdAt(target),
      columnId: currentColId,
      rowIndex: target,
      columnIndex: currentColIdx,
    });
  }
  applyLogicalScrollTop(target * geometry.value.rowHeight);
}

function scrollToHorizontalFraction(fraction: number): void {
  applyScrollLeft(clamp(fraction, 0, 1) * horizontalMetrics.value.maxScrollLeft);
}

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

function getVisibleRowRange(): BaseGridVisibleRowRange {
  return {
    first: rowWindow.value.visibleFirst,
    last: rowWindow.value.visibleLast,
  };
}

function isVisibleRangeLoaded(): boolean {
  const { visibleFirst, visibleLast } = rowWindow.value;
  return windowController.isRangeLoaded(visibleFirst, visibleLast, visibleColumnIds.value);
}

function getScrollMetrics(): BaseGridScrollMetrics {
  const current = geometry.value;
  return {
    rowCount: current.rowCount,
    rowHeight: current.rowHeight,
    viewportHeight: current.viewportHeight,
    logicalScrollTop: logicalScrollTop.value,
    logicalMaxScrollTop: current.logicalMaxScrollTop,
    physicalScrollTop: physicalScrollTop.value,
    physicalMaxScrollTop: current.physicalMaxScrollTop,
    isScaled: current.isScaled,
  };
}

function isGridCellActive(rowIndex: number, rowId: string | null, columnId: string): boolean {
  return isCellActive(selectionState.value, rowIndex, rowId, columnId);
}

function isGridCellSelected(
  rowIndex: number,
  rowId: string | null,
  columnId: string,
  columnIndex: number
): boolean {
  return isCellSelected(
    selectionState.value,
    rowIndex,
    rowId,
    columnId,
    columnIndex,
    selectionBounds.value
  );
}

onMounted(() => {
  maxPhysicalBodyHeight.value = measureRuntimeMaxPhysicalBodyHeight();
  syncViewportSize();

  const el = viewportRef.value;
  if (el && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncViewportSize);
    resizeObserver.observe(el);
  }
});

onBeforeUnmount(() => {
  locateGeneration += 1;
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
});

defineExpose({
  getVisibleRowRange,
  isVisibleRangeLoaded,
  getScrollMetrics,
  getHorizontalMetrics: () => horizontalMetrics.value,
  getMountedColumnCount: () =>
    (columnSplit.value.frozenLeftColumn ? 1 : 0) +
    virtualColumns.value.length +
    (columnSplit.value.actionColumnWidth > 0 ? 1 : 0),
  getActiveRowIndex: () => selectionState.value.active?.rowIndex ?? 0,
  getSelectionState: () => selectionState.value,
  getSelectionBounds: () => selectionBounds.value,
  getEditSession: () => editController.session.value,
  getRequestCount: () => windowController.getStats().totalRequests,
  getCacheStats: () => windowController.getStats(),
  scrollToFraction,
  scrollToRow,
  scrollToHorizontalFraction,
  stepRow,
  writeCellValue,
});
</script>

<template>
  <section
    class="base-grid"
    :data-clip-left="horizontalMetrics.hasLeftClip ? 'true' : 'false'"
    :data-clip-right="horizontalMetrics.hasRightClip ? 'true' : 'false'"
  >
    <div v-if="resolvedColumns.length === 0" class="base-grid__empty">
      <p>{{ emptyText }}</p>
    </div>
    <div
      v-else
      ref="viewportRef"
      class="base-grid__viewport"
      role="grid"
      aria-multiselectable="true"
      :tabindex="isActiveCellMounted ? -1 : 0"
      :aria-label="ariaLabel"
      :aria-rowcount="windowController.rowCount.value + 1"
      :aria-colcount="resolvedColumns.length + 1"
      @scroll="onViewportScroll"
      @wheel="onViewportWheel"
      @keydown="onViewportKeydown"
      @focusin="onViewportFocusIn"
      @focusout="onViewportFocusOut"
    >
      <div class="base-grid__header" role="rowgroup">
        <div
          class="base-grid__header-row"
          role="row"
          aria-rowindex="1"
          :style="{ width: `${horizontalMetrics.renderedRowWidth}px` }"
        >
          <div
            v-if="columnSplit.frozenLeftColumn && frozenLeftRegistration"
            class="base-grid__header-cell base-grid__header-cell--frozen-left"
            :class="{
              'base-grid__header-cell--numeric': frozenLeftRegistration.numeric,
            }"
            role="columnheader"
            aria-colindex="1"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            {{ columnSplit.frozenLeftColumn.label }}
          </div>

          <div
            class="base-grid__scroll-track"
            :style="{ minWidth: `${columnSplit.scrollableTotalWidth}px` }"
          >
            <div
              v-for="entry in virtualColumns"
              :key="entry.column.id"
              class="base-grid__header-cell base-grid__header-cell--virtual"
              :class="{
                'base-grid__header-cell--numeric': entry.registration.numeric,
              }"
              role="columnheader"
              :aria-colindex="entry.columnIndex + 1"
              :data-column-id="entry.column.id"
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              {{ entry.column.label }}
            </div>
          </div>

          <div
            class="base-grid__header-cell base-grid__header-cell--frozen-right"
            role="columnheader"
            :aria-colindex="resolvedColumns.length + 1"
            aria-label="操作"
            :style="{ width: `${columnSplit.actionColumnWidth}px` }"
          >
            <span aria-hidden="true">+</span>
          </div>
        </div>
      </div>

      <div
        class="base-grid__body"
        role="rowgroup"
        :style="{
          height: `${geometry.physicalTotalHeight}px`,
          width: `${horizontalMetrics.renderedRowWidth}px`,
        }"
        @mousedown="onBodyMouseDown"
        @dblclick="onBodyDoubleClick"
      >
        <div
          v-for="item in renderedRows"
          :key="item.slot.index"
          class="base-grid__row"
          role="row"
          :aria-rowindex="item.slot.index + 2"
          :data-row-index="item.slot.index"
          :data-row-id="item.record?.rowId"
          :style="{
            height: `${props.rowHeight}px`,
            width: `${horizontalMetrics.renderedRowWidth}px`,
            transform: `translateY(${item.slot.physicalTop}px)`,
          }"
        >
          <div
            v-if="columnSplit.frozenLeftColumn && frozenLeftRegistration"
            class="base-grid__cell base-grid__cell--frozen-left"
            :class="{
              'base-grid__cell--numeric': frozenLeftRegistration.numeric,
              'base-grid__cell--pending': !item.record,
              'base-grid__cell--editing': editController.isEditingCell(
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              ),
            }"
            role="gridcell"
            aria-colindex="1"
            :tabindex="
              isGridCellActive(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )
                ? 0
                : -1
            "
            :aria-selected="
              isGridCellSelected(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id,
                0
              )
                ? 'true'
                : 'false'
            "
            :aria-readonly="
              !frozenLeftRegistration.editable || columnSplit.frozenLeftColumn.readonly
                ? 'true'
                : undefined
            "
            :data-row-index="item.slot.index"
            :data-row-id="item.record?.rowId"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :data-active="
              isGridCellActive(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )
                ? 'true'
                : undefined
            "
            :data-selected="
              isGridCellSelected(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id,
                0
              )
                ? 'true'
                : undefined
            "
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            <BaseGridCellEditor
              v-if="
                editController.session.value &&
                editController.isEditingCell(
                  item.record?.rowId ?? null,
                  columnSplit.frozenLeftColumn.id
                )
              "
              :draft="editController.session.value.draft"
              :input-mode="frozenLeftRegistration.inputMode"
              :align="frozenLeftRegistration.align"
              :error-message="editController.session.value.errorMessage"
              :submitting="editController.session.value.submitting"
              :field-label="columnSplit.frozenLeftColumn.label"
              @update:draft="editController.setDraft"
              @commit="handleEditorCommit"
              @cancel="handleEditorCancel"
              @blur-outside="handleEditorBlurOutside"
            />
            <template v-else>{{
              item.record
                ? frozenLeftRegistration.formatDisplay(
                    item.record.cells[columnSplit.frozenLeftColumn.id]
                  )
                : '…'
            }}</template>
          </div>

          <div
            class="base-grid__scroll-track"
            :style="{ minWidth: `${columnSplit.scrollableTotalWidth}px` }"
          >
            <div
              v-for="entry in virtualColumns"
              :key="entry.column.id"
              class="base-grid__cell base-grid__cell--virtual"
              :class="{
                'base-grid__cell--numeric': entry.registration.numeric,
                'base-grid__cell--pending': !item.record,
                'base-grid__cell--editing': editController.isEditingCell(
                  item.record?.rowId ?? null,
                  entry.column.id
                ),
              }"
              role="gridcell"
              :aria-colindex="entry.columnIndex + 1"
              :tabindex="
                isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ? 0
                  : -1
              "
              :aria-selected="
                isGridCellSelected(
                  item.slot.index,
                  item.record?.rowId ?? null,
                  entry.column.id,
                  entry.columnIndex
                )
                  ? 'true'
                  : 'false'
              "
              :aria-readonly="entry.readonly ? 'true' : undefined"
              :data-row-index="item.slot.index"
              :data-row-id="item.record?.rowId"
              :data-column-id="entry.column.id"
              :data-active="
                isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ? 'true'
                  : undefined
              "
              :data-selected="
                isGridCellSelected(
                  item.slot.index,
                  item.record?.rowId ?? null,
                  entry.column.id,
                  entry.columnIndex
                )
                  ? 'true'
                  : undefined
              "
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              <BaseGridCellEditor
                v-if="
                  editController.session.value &&
                  editController.isEditingCell(item.record?.rowId ?? null, entry.column.id)
                "
                :draft="editController.session.value.draft"
                :input-mode="entry.registration.inputMode"
                :align="entry.registration.align"
                :error-message="editController.session.value.errorMessage"
                :submitting="editController.session.value.submitting"
                :field-label="entry.column.label"
                @update:draft="editController.setDraft"
                @commit="handleEditorCommit"
                @cancel="handleEditorCancel"
                @blur-outside="handleEditorBlurOutside"
              />
              <template v-else>{{
                item.record
                  ? entry.registration.formatDisplay(item.record.cells[entry.column.id])
                  : ''
              }}</template>
            </div>
          </div>

          <div
            class="base-grid__cell base-grid__cell--frozen-right"
            role="gridcell"
            :aria-colindex="resolvedColumns.length + 1"
            :style="{ width: `${columnSplit.actionColumnWidth}px` }"
          />
        </div>
      </div>
    </div>
  </section>
</template>
