import { clamp } from '@linnya/foundation';
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  BASE_GRID_HEADER_HEIGHT,
  type BaseGridColumn,
  type BaseGridRowHeight,
  type BaseGridScrollMetrics,
  type BaseGridVisibleRowRange,
} from '../definitions/gridTypes';
import {
  computeScrollLeftToRevealColumn,
  type HorizontalScrollMetrics,
  type SplitGridColumnsResult,
} from '../functions/columnLayout';
import {
  BASE_GRID_GROUP_HEADER_HEIGHT,
  DEFAULT_ROW_OVERSCAN,
  applyWheelLogicalDelta,
  computeArithmeticRowWindow,
  computeRowScrollGeometry,
  computeScrollTopToRevealRow,
  logicalToPhysicalScrollTop,
  normalizeWheelDeltaY,
  reconcileNativeScrollTop,
  rowBoundsAtIndex,
  rowIndexAtLogicalY,
} from '../functions/rowPositionMapping';
import { measureRuntimeMaxPhysicalBodyHeight } from './measureRuntimeScrollCap';

export interface GridViewportScrollOptions {
  readonly viewportRef: ShallowRef<HTMLDivElement | null>;
  readonly viewportWidth: ShallowRef<number>;
  readonly scrollLeft: ShallowRef<number>;
  readonly rowCount: Ref<number>;
  readonly rowHeight: Ref<BaseGridRowHeight>;
  readonly bottomInset?: Ref<number>;
  readonly groupHeaderIndices?: ComputedRef<readonly number[]>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly columnSplit: ComputedRef<SplitGridColumnsResult>;
  readonly horizontalMetrics: ComputedRef<HorizontalScrollMetrics>;
  readonly onViewportResized: () => void;
}

/**
 * 编排视口尺寸测量、运行时滚动上限探测、算术行窗口定位、超长表滚轮 1:1 步进与目标格滚入。
 */
export function useGridViewportScroll(options: GridViewportScrollOptions) {
  const viewportHeight = shallowRef(0);
  const maxPhysicalBodyHeight = shallowRef(15_000_000);
  const logicalScrollTop = shallowRef(0);
  const physicalScrollTop = shallowRef(0);

  // 记下最近一次程序写回的物理 scrollTop，避免原生 scroll 回调按比例反算覆盖近处滚轮的精确行位置。
  let lastSyncedPhysicalScrollTop = 0;
  let resizeObserver: ResizeObserver | null = null;

  function geometryFor(rowCount: number, groupHeaderIndices?: readonly number[]) {
    return computeRowScrollGeometry({
      rowCount,
      rowHeight: options.rowHeight.value,
      viewportHeight: viewportHeight.value,
      maxPhysicalHeight: maxPhysicalBodyHeight.value,
      bottomInset: options.bottomInset?.value,
      groupHeaderIndices,
      groupHeaderHeight: BASE_GRID_GROUP_HEADER_HEIGHT,
    });
  }
  const geometry = computed(() => geometryFor(options.rowCount.value, options.groupHeaderIndices?.value));

  const rowWindow = computed(() =>
    computeArithmeticRowWindow(
      geometry.value,
      logicalScrollTop.value,
      physicalScrollTop.value,
      DEFAULT_ROW_OVERSCAN
    )
  );

  function syncViewportSize(): void {
    const el = options.viewportRef.value;
    if (!el?.isConnected) return;
    viewportHeight.value = Math.max(0, el.clientHeight - BASE_GRID_HEADER_HEIGHT);
    options.viewportWidth.value = el.clientWidth;
    options.onViewportResized();
  }

  function applyLogicalScrollTop(nextLogical: number): void {
    const el = options.viewportRef.value;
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
    const el = options.viewportRef.value;
    const clamped = clamp(nextScrollLeft, 0, options.horizontalMetrics.value.maxScrollLeft);
    if (el) {
      el.scrollLeft = clamped;
      options.scrollLeft.value = el.scrollLeft;
    } else {
      options.scrollLeft.value = clamped;
    }
  }

  function revealCell(rowIndex: number | null, columnIndex: number | null): void {
    if (rowIndex !== null) {
      const nextLogical = computeScrollTopToRevealRow(
        geometry.value,
        logicalScrollTop.value,
        rowIndex
      );
      applyLogicalScrollTop(nextLogical);
    }
    if (columnIndex !== null) {
      const nextLeft = computeScrollLeftToRevealColumn({
        columnIndex,
        columns: options.resolvedColumns.value,
        frozenLeftWidth: options.columnSplit.value.pinnedLeftWidth,
        frozenColumnCount: options.columnSplit.value.frozenLeftColumns.length,
        actionColumnWidth: options.columnSplit.value.isActionColumnSticky
          ? options.columnSplit.value.actionColumnWidth
          : 0,
        viewportWidth: options.viewportWidth.value,
        currentScrollLeft: options.scrollLeft.value,
        maxScrollLeft: options.horizontalMetrics.value.maxScrollLeft,
      });
      if (nextLeft !== options.scrollLeft.value) {
        applyScrollLeft(nextLeft);
      }
    }
  }

  function onViewportScroll(): void {
    const el = options.viewportRef.value;
    if (!el) return;
    options.scrollLeft.value = el.scrollLeft;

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

    const el = options.viewportRef.value;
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
      options.scrollLeft.value = el.scrollLeft;
    }
    const nextLogical = applyWheelLogicalDelta(currentGeometry, logicalScrollTop.value, deltaY);
    applyLogicalScrollTop(nextLogical);
  }

  function scrollToFraction(fraction: number): void {
    const clamped = clamp(fraction, 0, 1);
    applyLogicalScrollTop(clamped * geometry.value.logicalMaxScrollTop);
  }

  function scrollToHorizontalFraction(fraction: number): void {
    applyScrollLeft(clamp(fraction, 0, 1) * options.horizontalMetrics.value.maxScrollLeft);
  }

  function getVisibleRowRange(): BaseGridVisibleRowRange {
    return {
      first: rowWindow.value.visibleFirst,
      last: rowWindow.value.visibleLast,
    };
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

  watch(options.rowHeight, (nextHeight, prevHeight) => {
    if (nextHeight === prevHeight || prevHeight <= 0) return;
    // 切换行高档位时保持视口首行不变，避免滚动偏移按旧行高解释而跳到别的行。
    const prevGeometry = computeRowScrollGeometry({
      rowCount: options.rowCount.value,
      rowHeight: prevHeight,
      viewportHeight: viewportHeight.value,
      maxPhysicalHeight: maxPhysicalBodyHeight.value,
      bottomInset: options.bottomInset?.value,
      groupHeaderIndices: options.groupHeaderIndices?.value,
      groupHeaderHeight: BASE_GRID_GROUP_HEADER_HEIGHT,
    });
    const anchorRow = rowIndexAtLogicalY(prevGeometry, logicalScrollTop.value);
    applyLogicalScrollTop(rowBoundsAtIndex(geometry.value, anchorRow).top);
  });

  onMounted(() => {
    maxPhysicalBodyHeight.value = measureRuntimeMaxPhysicalBodyHeight();
    syncViewportSize();

    const el = options.viewportRef.value;
    if (el && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncViewportSize);
      resizeObserver.observe(el);
    }
  });

  onActivated(syncViewportSize);

  onBeforeUnmount(() => {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  });

  return {
    viewportHeight,
    logicalScrollTop,
    physicalScrollTop,
    geometry,
    rowWindow,
    windowFor(rowCount: number, groupHeaderIndices?: readonly number[]) {
      return computeArithmeticRowWindow(
        geometryFor(rowCount, groupHeaderIndices),
        logicalScrollTop.value,
        physicalScrollTop.value,
        DEFAULT_ROW_OVERSCAN
      );
    },
    syncViewportSize,
    applyLogicalScrollTop,
    applyScrollLeft,
    revealCell,
    onViewportScroll,
    onViewportWheel,
    scrollToFraction,
    scrollToHorizontalFraction,
    getVisibleRowRange,
    getScrollMetrics,
  };
}
