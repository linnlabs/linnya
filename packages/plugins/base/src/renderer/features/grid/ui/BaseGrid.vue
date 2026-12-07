<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { clamp } from '@linnya/foundation';
import { onNextFrame } from '@linnya/renderer-ui';
import { useVirtualizer } from '@tanstack/vue-virtual';
import {
  computed,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
} from 'vue';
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
  BASE_GRID_ACTION_COLUMN_WIDTH,
  DEFAULT_COLUMN_OVERSCAN,
  collectProjectedColumnIds,
  computeHorizontalScrollMetrics,
  splitGridColumns,
  type HorizontalScrollMetrics,
} from '../functions/columnLayout';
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
import { useRowWindowController } from '../orchestration/useRowWindowController';

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns?: readonly BaseGridColumn[];
    rowHeight?: BaseGridRowHeight;
    prefetchEnabled?: boolean;
    emptyText?: string;
    ariaLabel?: string;
  }>(),
  {
    columns: undefined,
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
const activeRowIndex = shallowRef(0);

// 记下最近一次程序写回的物理 scrollTop，避免原生 scroll 回调按比例反算覆盖近处滚轮的精确行位置。
let lastSyncedPhysicalScrollTop = 0;
let resizeObserver: ResizeObserver | null = null;
let cancelInitialMeasureFrame: (() => void) | null = null;

const resolvedColumns = computed<readonly BaseGridColumn[]>(() => {
  if (props.columns && props.columns.length > 0) return props.columns;
  return props.table.columnIds.map((id, index) => ({
    id,
    label: id,
    type: index > 0 && index % 2 === 1 ? 'number' : 'text',
    width: BASE_GRID_DEFAULT_COLUMN_WIDTH,
  }));
});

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

const virtualColumns = computed(() => {
  const split = columnSplit.value;
  return columnVirtualizer.value.getVirtualItems().map(item => ({
    virtual: item,
    column: split.scrollableColumns[item.index],
    columnIndex: item.index + 1,
    offsetInTrack: item.start - split.frozenLeftWidth,
  }));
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
    // 首次尺寸测量前先请求首屏约前 10 列，避免挂载初帧只有标题列有数据。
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

const renderedRows = computed(() => {
  void windowController.revision.value;
  return rowWindow.value.items.map(slot => ({
    slot,
    record: windowController.getRow(slot.index),
  }));
});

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

watch(prefetchEnabledRef, enabled => {
  windowController.setPrefetchEnabled(enabled);
});

watch(
  [sourceRef, containerIdRef, sortsRef],
  () => {
    logicalScrollTop.value = 0;
    physicalScrollTop.value = 0;
    scrollLeft.value = 0;
    lastSyncedPhysicalScrollTop = 0;
    activeRowIndex.value = 0;
    if (viewportRef.value) {
      viewportRef.value.scrollTop = 0;
      viewportRef.value.scrollLeft = 0;
    }
    windowController.reset();
  }
);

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

function stepRow(action: RowKeyboardStepAction): number {
  const count = windowController.rowCount.value;
  if (count <= 0) return -1;
  const nextRow = stepRowIndexByKeyboard(
    activeRowIndex.value,
    count,
    geometry.value.viewportHeight,
    geometry.value.rowHeight,
    action
  );
  activeRowIndex.value = nextRow;
  const nextLogical = computeScrollTopToRevealRow(geometry.value, logicalScrollTop.value, nextRow);
  applyLogicalScrollTop(nextLogical);
  return nextRow;
}

function onViewportKeydown(event: KeyboardEvent): void {
  if (windowController.rowCount.value <= 0) return;
  const hasPrimaryMod = event.metaKey || event.ctrlKey;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    stepRow(hasPrimaryMod ? 'last' : 'down');
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    stepRow(hasPrimaryMod ? 'first' : 'up');
    return;
  }
  if (event.key === 'PageDown') {
    event.preventDefault();
    stepRow('pageDown');
    return;
  }
  if (event.key === 'PageUp') {
    event.preventDefault();
    stepRow('pageUp');
    return;
  }
  if (event.key === 'Home') {
    event.preventDefault();
    stepRow('first');
    return;
  }
  if (event.key === 'End') {
    event.preventDefault();
    stepRow('last');
  }
}

function scrollToFraction(fraction: number): void {
  const clamped = clamp(fraction, 0, 1);
  applyLogicalScrollTop(clamped * geometry.value.logicalMaxScrollTop);
}

function scrollToRow(rowIndex: number): void {
  const count = windowController.rowCount.value;
  if (count <= 0) return;
  const target = clamp(Math.floor(rowIndex), 0, count - 1);
  activeRowIndex.value = target;
  applyLogicalScrollTop(target * geometry.value.rowHeight);
}

function scrollToHorizontalFraction(fraction: number): void {
  const el = viewportRef.value;
  if (!el) return;
  const target = clamp(fraction, 0, 1) * horizontalMetrics.value.maxScrollLeft;
  el.scrollLeft = target;
  scrollLeft.value = el.scrollLeft;
}

function getVisibleRowRange(): BaseGridVisibleRowRange {
  return {
    first: rowWindow.value.visibleFirst,
    last: rowWindow.value.visibleLast,
  };
}

function isVisibleRangeLoaded(): boolean {
  const { visibleFirst, visibleLast } = rowWindow.value;
  return windowController.isRangeLoaded(visibleFirst, visibleLast, projectedColumnIds.value);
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

function formatCellValue(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

onMounted(() => {
  maxPhysicalBodyHeight.value = measureRuntimeMaxPhysicalBodyHeight();
  syncViewportSize();
  cancelInitialMeasureFrame = onNextFrame(syncViewportSize);

  const el = viewportRef.value;
  if (el && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncViewportSize);
    resizeObserver.observe(el);
  }
});

onBeforeUnmount(() => {
  if (cancelInitialMeasureFrame) {
    cancelInitialMeasureFrame();
    cancelInitialMeasureFrame = null;
  }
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
  getActiveRowIndex: () => activeRowIndex.value,
  getRequestCount: () => windowController.getStats().totalRequests,
  getCacheStats: () => windowController.getStats(),
  scrollToFraction,
  scrollToRow,
  scrollToHorizontalFraction,
  stepRow,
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
      tabindex="0"
      :aria-label="ariaLabel"
      :aria-rowcount="windowController.rowCount.value + 1"
      :aria-colcount="resolvedColumns.length + 1"
      @scroll="onViewportScroll"
      @wheel="onViewportWheel"
      @keydown="onViewportKeydown"
    >
      <div
        class="base-grid__header"
        role="row"
        aria-rowindex="1"
        :style="{ width: `${horizontalMetrics.renderedRowWidth}px` }"
      >
        <div
          v-if="columnSplit.frozenLeftColumn"
          class="base-grid__header-cell base-grid__header-cell--frozen-left"
          role="columnheader"
          aria-colindex="1"
          :data-column-id="columnSplit.frozenLeftColumn.id"
          :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
        >
          <span class="base-grid__cell-text">{{ columnSplit.frozenLeftColumn.label }}</span>
        </div>

        <div
          class="base-grid__scroll-track"
          :style="{ minWidth: `${columnSplit.scrollableTotalWidth}px` }"
        >
          <div
            v-for="entry in virtualColumns"
            :key="entry.column.id"
            class="base-grid__header-cell base-grid__header-cell--virtual"
            :class="{ 'base-grid__header-cell--numeric': entry.column.type === 'number' }"
            role="columnheader"
            :aria-colindex="entry.columnIndex + 1"
            :data-column-id="entry.column.id"
            :style="{
              width: `${entry.virtual.size}px`,
              transform: `translateX(${entry.offsetInTrack}px)`,
            }"
          >
            <span class="base-grid__cell-text">{{ entry.column.label }}</span>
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

      <div
        class="base-grid__body"
        role="rowgroup"
        :style="{
          height: `${geometry.physicalTotalHeight}px`,
          width: `${horizontalMetrics.renderedRowWidth}px`,
        }"
      >
        <div
          v-for="item in renderedRows"
          :key="item.slot.index"
          class="base-grid__row"
          :class="{ 'base-grid__row--active': item.slot.index === activeRowIndex }"
          role="row"
          :aria-rowindex="item.slot.index + 2"
          :data-row-index="item.slot.index"
          :style="{
            height: `${props.rowHeight}px`,
            width: `${horizontalMetrics.renderedRowWidth}px`,
            transform: `translateY(${item.slot.physicalTop}px)`,
          }"
          @click="activeRowIndex = item.slot.index"
        >
          <div
            v-if="columnSplit.frozenLeftColumn"
            class="base-grid__cell base-grid__cell--frozen-left"
            :class="{ 'base-grid__cell--pending': !item.record }"
            role="gridcell"
            aria-colindex="1"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            <span class="base-grid__cell-text">
              {{ item.record ? formatCellValue(item.record.cells[columnSplit.frozenLeftColumn.id]) : '…' }}
            </span>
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
                'base-grid__cell--numeric': entry.column.type === 'number',
                'base-grid__cell--pending': !item.record,
              }"
              role="gridcell"
              :aria-colindex="entry.columnIndex + 1"
              :data-column-id="entry.column.id"
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              <span class="base-grid__cell-text">
                {{ item.record ? formatCellValue(item.record.cells[entry.column.id]) : '' }}
              </span>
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
