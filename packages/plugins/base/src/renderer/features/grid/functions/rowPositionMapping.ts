import { clamp } from '@linnya/foundation';
import type { BaseGridRowHeight } from '../definitions/gridTypes';

/**
 * 预留低于高分屏 Chromium 16,777,214px 滚动顶棚的安全物理高度上限，
 * 防止虚拟行坐标落入 LayoutUnit 溢出边界造成裁切或跳动。
 */
export const DEFAULT_MAX_PHYSICAL_BODY_HEIGHT = 15_000_000;
export const DEFAULT_ROW_OVERSCAN = 8;
/** 分组组头始终维持紧凑单行高度，不随数据行高档位（56/88/128）拉高。 */
export const BASE_GRID_GROUP_HEADER_HEIGHT = 36;

const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;
const PHYSICAL_SYNC_EPSILON_PX = 0.5;

export interface RowScrollGeometryInput {
  readonly rowCount: number;
  readonly rowHeight: BaseGridRowHeight;
  readonly viewportHeight: number;
  readonly maxPhysicalHeight?: number;
  readonly bottomInset?: number;
  readonly groupHeaderIndices?: readonly number[];
  readonly groupHeaderHeight?: number;
}

export interface RowScrollGeometry {
  readonly rowCount: number;
  readonly rowHeight: BaseGridRowHeight;
  readonly groupHeaderIndices: readonly number[];
  readonly groupHeaderHeight: number;
  readonly viewportHeight: number;
  readonly maxPhysicalHeight: number;
  readonly bottomInset: number;
  readonly logicalTotalHeight: number;
  readonly logicalMaxScrollTop: number;
  readonly physicalTotalHeight: number;
  readonly physicalMaxScrollTop: number;
  readonly isScaled: boolean;
}

export interface ScrollReconcileInput {
  readonly geometry: RowScrollGeometry;
  readonly currentLogicalScrollTop: number;
  readonly lastSyncedPhysicalScrollTop: number;
  readonly actualPhysicalScrollTop: number;
}

export interface ScrollReconcileResult {
  readonly logicalScrollTop: number;
  readonly physicalScrollTop: number;
  readonly syncedFromNative: boolean;
}

export interface VirtualRowSlot {
  readonly index: number;
  readonly logicalTop: number;
  readonly physicalTop: number;
  readonly height: number;
}

export interface RowVerticalBounds {
  readonly top: number;
  readonly height: number;
}

function hasDistinctGroupHeaders(geometry: Pick<RowScrollGeometry, 'groupHeaderIndices' | 'groupHeaderHeight' | 'rowHeight'>): boolean {
  return geometry.groupHeaderIndices.length > 0 && geometry.groupHeaderHeight !== geometry.rowHeight;
}

function countGroupHeadersBefore(headerIndices: readonly number[], rowIndex: number): number {
  let low = 0;
  let high = headerIndices.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (headerIndices[mid] < rowIndex) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

export function rowBoundsAtIndex(geometry: RowScrollGeometry, rowIndex: number): RowVerticalBounds {
  if (geometry.rowCount <= 0) return { top: 0, height: geometry.rowHeight };
  const clampedIndex = clamp(Math.floor(rowIndex), 0, geometry.rowCount - 1);
  if (!hasDistinctGroupHeaders(geometry)) {
    return { top: clampedIndex * geometry.rowHeight, height: geometry.rowHeight };
  }
  const { groupHeaderIndices, groupHeaderHeight, rowHeight } = geometry;
  const headersBefore = countGroupHeadersBefore(groupHeaderIndices, clampedIndex);
  const top = clampedIndex * rowHeight + headersBefore * (groupHeaderHeight - rowHeight);
  const isHeader =
    headersBefore < groupHeaderIndices.length && groupHeaderIndices[headersBefore] === clampedIndex;
  return { top, height: isHeader ? groupHeaderHeight : rowHeight };
}

export function rowIndexAtLogicalY(geometry: RowScrollGeometry, logicalY: number): number {
  if (geometry.rowCount <= 0) return 0;
  const maxIndex = geometry.rowCount - 1;
  const clampedY = Math.max(0, logicalY);
  if (!hasDistinctGroupHeaders(geometry)) {
    return Math.min(maxIndex, Math.floor(clampedY / geometry.rowHeight));
  }
  const { groupHeaderIndices, groupHeaderHeight, rowHeight } = geometry;
  const diff = groupHeaderHeight - rowHeight;
  let low = 0;
  let high = groupHeaderIndices.length - 1;
  let lastHeaderBeforeOrAt = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const headerTop = groupHeaderIndices[mid] * rowHeight + mid * diff;
    if (headerTop <= clampedY) {
      lastHeaderBeforeOrAt = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (lastHeaderBeforeOrAt < 0) {
    return Math.min(maxIndex, Math.floor(clampedY / rowHeight));
  }
  const headerIndex = groupHeaderIndices[lastHeaderBeforeOrAt];
  const headerTop = headerIndex * rowHeight + lastHeaderBeforeOrAt * diff;
  const headerBottom = headerTop + groupHeaderHeight;
  if (clampedY < headerBottom) {
    return Math.min(maxIndex, headerIndex);
  }
  return Math.min(maxIndex, headerIndex + 1 + Math.floor((clampedY - headerBottom) / rowHeight));
}

export interface ComputedRowWindow {
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
  readonly items: readonly VirtualRowSlot[];
}

export type RowKeyboardStepAction = 'up' | 'down' | 'pageUp' | 'pageDown' | 'first' | 'last';

export function computeRowScrollGeometry(input: RowScrollGeometryInput): RowScrollGeometry {
  const rowCount = Math.max(0, Math.floor(input.rowCount));
  const viewportHeight = Math.max(0, input.viewportHeight);
  const maxPhysicalHeight = Math.max(
    1,
    Math.floor(input.maxPhysicalHeight ?? DEFAULT_MAX_PHYSICAL_BODY_HEIGHT)
  );
  const groupHeaderIndices = input.groupHeaderIndices ?? [];
  const groupHeaderHeight = input.groupHeaderHeight ?? BASE_GRID_GROUP_HEADER_HEIGHT;
  const distinctHeaderCount =
    groupHeaderIndices.length > 0 && groupHeaderHeight !== input.rowHeight
      ? groupHeaderIndices.length
      : 0;
  const bottomInset = Math.min(maxPhysicalHeight, input.bottomInset ?? 0);
  const logicalTotalHeight =
    rowCount * input.rowHeight +
    distinctHeaderCount * (groupHeaderHeight - input.rowHeight) +
    bottomInset;
  const logicalMaxScrollTop = Math.max(0, logicalTotalHeight - viewportHeight);
  const physicalTotalHeight = Math.min(logicalTotalHeight, maxPhysicalHeight);
  const physicalMaxScrollTop = Math.max(0, physicalTotalHeight - viewportHeight);
  const isScaled = logicalMaxScrollTop > physicalMaxScrollTop && physicalMaxScrollTop > 0;

  return {
    rowCount,
    rowHeight: input.rowHeight,
    groupHeaderIndices,
    groupHeaderHeight,
    viewportHeight,
    maxPhysicalHeight,
    bottomInset,
    logicalTotalHeight,
    logicalMaxScrollTop,
    physicalTotalHeight,
    physicalMaxScrollTop,
    isScaled,
  };
}

export function logicalToPhysicalScrollTop(
  geometry: RowScrollGeometry,
  logicalScrollTop: number
): number {
  const clamped = clamp(logicalScrollTop, 0, geometry.logicalMaxScrollTop);
  if (!geometry.isScaled) return clamped;
  if (clamped <= 0) return 0;
  if (clamped >= geometry.logicalMaxScrollTop) return geometry.physicalMaxScrollTop;
  return (clamped / geometry.logicalMaxScrollTop) * geometry.physicalMaxScrollTop;
}

export function physicalToLogicalScrollTop(
  geometry: RowScrollGeometry,
  physicalScrollTop: number
): number {
  const clamped = clamp(physicalScrollTop, 0, geometry.physicalMaxScrollTop);
  if (!geometry.isScaled) return clamped;
  if (clamped <= 0) return 0;
  // 原生滚动条拖到底端时可能存在亚像素截断，留半像素容差确保稳定落到末行。
  if (clamped >= geometry.physicalMaxScrollTop - PHYSICAL_SYNC_EPSILON_PX) {
    return geometry.logicalMaxScrollTop;
  }
  return (clamped / geometry.physicalMaxScrollTop) * geometry.logicalMaxScrollTop;
}

export function normalizeWheelDeltaY(
  deltaY: number,
  deltaMode: number,
  rowHeight: BaseGridRowHeight,
  viewportHeight: number
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  if (deltaMode === DOM_DELTA_LINE) return deltaY * rowHeight;
  if (deltaMode === DOM_DELTA_PAGE) return deltaY * Math.max(rowHeight, viewportHeight);
  return deltaY;
}

/**
 * 超长表处于压缩比例模式时，滚轮增量直接作用在逻辑像素上，
 * 避免物理 scrollTop 按比例放大导致近距离滚轮跳行。
 */
export function applyWheelLogicalDelta(
  geometry: RowScrollGeometry,
  currentLogicalScrollTop: number,
  pixelDeltaY: number
): number {
  return clamp(currentLogicalScrollTop + pixelDeltaY, 0, geometry.logicalMaxScrollTop);
}

/**
 * 区分程序刚同步过的物理滚动位置与用户拖动滚动条产生的新位置：
 * 程序同步或纯横向滚动触发的 scroll 事件不回算覆盖精确的逻辑偏移。
 */
export function reconcileNativeScrollTop(input: ScrollReconcileInput): ScrollReconcileResult {
  const { geometry, currentLogicalScrollTop, lastSyncedPhysicalScrollTop, actualPhysicalScrollTop } =
    input;
  const clampedPhysical = clamp(actualPhysicalScrollTop, 0, geometry.physicalMaxScrollTop);

  if (!geometry.isScaled) {
    return {
      logicalScrollTop: clamp(clampedPhysical, 0, geometry.logicalMaxScrollTop),
      physicalScrollTop: clampedPhysical,
      syncedFromNative: true,
    };
  }

  if (Math.abs(clampedPhysical - lastSyncedPhysicalScrollTop) < PHYSICAL_SYNC_EPSILON_PX) {
    return {
      logicalScrollTop: clamp(currentLogicalScrollTop, 0, geometry.logicalMaxScrollTop),
      physicalScrollTop: clampedPhysical,
      syncedFromNative: false,
    };
  }

  return {
    logicalScrollTop: physicalToLogicalScrollTop(geometry, clampedPhysical),
    physicalScrollTop: clampedPhysical,
    syncedFromNative: true,
  };
}

/**
 * 按统一行高用算术直接计算可见行与渲染槽位，不分配随总行数增长的位置表。
 * 压缩模式下把每行锚定到当前物理 scrollTop 附近，保证屏幕内像素位置严格连续。
 */
export function computeArithmeticRowWindow(
  geometry: RowScrollGeometry,
  logicalScrollTop: number,
  physicalScrollTop: number,
  overscan: number = DEFAULT_ROW_OVERSCAN
): ComputedRowWindow {
  if (geometry.rowCount === 0 || geometry.viewportHeight <= 0) {
    return {
      visibleFirst: 0,
      visibleLast: -1,
      renderFirst: 0,
      renderLast: -1,
      items: [],
    };
  }

  const clampedLogical = clamp(logicalScrollTop, 0, geometry.logicalMaxScrollTop);
  const clampedPhysical = clamp(physicalScrollTop, 0, geometry.physicalMaxScrollTop);
  const safeOverscan = Math.max(0, Math.floor(overscan));

  const visibleFirst = rowIndexAtLogicalY(geometry, clampedLogical);
  const visibleLast = Math.max(
    visibleFirst,
    rowIndexAtLogicalY(
      geometry,
      Math.max(clampedLogical, clampedLogical + geometry.viewportHeight - 1)
    )
  );
  const renderFirst = Math.max(0, visibleFirst - safeOverscan);
  const renderLast = Math.min(geometry.rowCount - 1, visibleLast + safeOverscan);

  const items: VirtualRowSlot[] = [];
  for (let index = renderFirst; index <= renderLast; index += 1) {
    const { top: logicalTop, height } = rowBoundsAtIndex(geometry, index);
    const physicalTop = geometry.isScaled
      ? clampedPhysical + (logicalTop - clampedLogical)
      : logicalTop;
    items.push({ index, logicalTop, physicalTop, height });
  }

  return {
    visibleFirst,
    visibleLast,
    renderFirst,
    renderLast,
    items,
  };
}

export function stepRowIndexByKeyboard(
  currentRowIndex: number,
  rowCount: number,
  viewportHeight: number,
  rowHeight: BaseGridRowHeight,
  action: RowKeyboardStepAction
): number {
  if (rowCount <= 0) return -1;
  const maxIndex = rowCount - 1;
  const current = clamp(Math.floor(currentRowIndex), 0, maxIndex);
  const pageSize = Math.max(1, Math.floor(viewportHeight / rowHeight));

  switch (action) {
    case 'up':
      return Math.max(0, current - 1);
    case 'down':
      return Math.min(maxIndex, current + 1);
    case 'pageUp':
      return Math.max(0, current - pageSize);
    case 'pageDown':
      return Math.min(maxIndex, current + pageSize);
    case 'first':
      return 0;
    case 'last':
      return maxIndex;
  }
}

export function computeScrollTopToRevealRow(
  geometry: RowScrollGeometry,
  currentLogicalScrollTop: number,
  targetRowIndex: number
): number {
  if (geometry.rowCount <= 0 || geometry.viewportHeight <= 0) return 0;
  const clampedRow = clamp(Math.floor(targetRowIndex), 0, geometry.rowCount - 1);
  const clampedLogical = clamp(currentLogicalScrollTop, 0, geometry.logicalMaxScrollTop);
  const { top: rowTop, height } = rowBoundsAtIndex(geometry, clampedRow);
  const rowBottom = rowTop + height;
  const visibleHeight = Math.max(1, geometry.viewportHeight - geometry.bottomInset);

  if (rowTop < clampedLogical) {
    return clamp(rowTop, 0, geometry.logicalMaxScrollTop);
  }
  if (rowBottom > clampedLogical + visibleHeight) {
    return clamp(rowBottom - visibleHeight, 0, geometry.logicalMaxScrollTop);
  }
  return clampedLogical;
}

/** 浏览器可能取整滚动像素，交还实际位置供两个虚拟窗口同步。 */
export function scrollRowViewport(
  geometry: RowScrollGeometry, viewport: HTMLElement | null | undefined, requested: number
) {
  const logical = clamp(requested, 0, geometry.logicalMaxScrollTop);
  const target = logicalToPhysicalScrollTop(geometry, logical);
  if (!viewport) return { logical, physical: target };
  viewport.scrollTop = target;
  return { logical, physical: viewport.scrollTop };
}
