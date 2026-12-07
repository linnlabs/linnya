import { describe, expect, it } from 'vitest';
import {
  applyWheelLogicalDelta,
  computeArithmeticRowWindow,
  computeRowScrollGeometry,
  computeScrollTopToRevealRow,
  logicalToPhysicalScrollTop,
  normalizeWheelDeltaY,
  physicalToLogicalScrollTop,
  reconcileNativeScrollTop,
  stepRowIndexByKeyboard,
} from './rowPositionMapping';

describe('rowPositionMapping', () => {
  it('stays unscaled for 100k rows and scales for 1M rows under runtime cap', () => {
    const medium = computeRowScrollGeometry({
      rowCount: 100_000,
      rowHeight: 36,
      viewportHeight: 828,
      maxPhysicalHeight: 15_000_000,
    });
    expect(medium.isScaled).toBe(false);
    expect(medium.physicalTotalHeight).toBe(3_600_000);
    expect(medium.physicalMaxScrollTop).toBe(medium.logicalMaxScrollTop);

    const million = computeRowScrollGeometry({
      rowCount: 1_000_000,
      rowHeight: 36,
      viewportHeight: 828,
      maxPhysicalHeight: 15_000_000,
    });
    expect(million.isScaled).toBe(true);
    expect(million.logicalTotalHeight).toBe(36_000_000);
    expect(million.physicalTotalHeight).toBe(15_000_000);
  });

  it('reaches the exact last row at 1M rows across all three row heights', () => {
    for (const rowHeight of [36, 56, 88] as const) {
      const geometry = computeRowScrollGeometry({
        rowCount: 1_000_000,
        rowHeight,
        viewportHeight: 800,
        maxPhysicalHeight: 15_000_000,
      });

      const bottomLogical = physicalToLogicalScrollTop(geometry, geometry.physicalMaxScrollTop);
      expect(bottomLogical).toBe(geometry.logicalMaxScrollTop);

      const window = computeArithmeticRowWindow(
        geometry,
        bottomLogical,
        geometry.physicalMaxScrollTop,
        4
      );
      expect(window.visibleLast).toBe(999_999);

      const lastSlot = window.items[window.items.length - 1];
      expect(lastSlot?.index).toBe(999_999);
      expect((lastSlot?.physicalTop ?? 0) + rowHeight).toBeCloseTo(geometry.physicalTotalHeight, 5);
    }
  });

  it('advances row-by-row without skipping when wheel scrolling in the middle of 1M rows', () => {
    const geometry = computeRowScrollGeometry({
      rowCount: 1_000_000,
      rowHeight: 88,
      viewportHeight: 800,
      maxPhysicalHeight: 15_000_000,
    });

    // 从第 500,000 行起，每次滚动精确一行高度，即使经过物理滚动条取整回写也不得跳行。
    let logicalTop = 500_000 * geometry.rowHeight;
    let lastSyncedPhysical = Math.round(logicalToPhysicalScrollTop(geometry, logicalTop));

    const visitedFirstRows: number[] = [];
    for (let step = 0; step < 30; step += 1) {
      logicalTop = applyWheelLogicalDelta(geometry, logicalTop, geometry.rowHeight);
      // 模拟浏览器把 scrollTop 取整成整数像素，再触发异步 scroll 事件。
      const roundedPhysical = Math.round(logicalToPhysicalScrollTop(geometry, logicalTop));
      lastSyncedPhysical = roundedPhysical;

      const reconciled = reconcileNativeScrollTop({
        geometry,
        currentLogicalScrollTop: logicalTop,
        lastSyncedPhysicalScrollTop: lastSyncedPhysical,
        actualPhysicalScrollTop: roundedPhysical,
      });
      expect(reconciled.syncedFromNative).toBe(false);
      logicalTop = reconciled.logicalScrollTop;

      const rowWindow = computeArithmeticRowWindow(geometry, logicalTop, roundedPhysical, 2);
      visitedFirstRows.push(rowWindow.visibleFirst);
    }

    expect(visitedFirstRows).toEqual(Array.from({ length: 30 }, (_, i) => 500_001 + i));
  });

  it('maps scrollbar thumb drag in scaled mode while preserving top, middle, and bottom', () => {
    const geometry = computeRowScrollGeometry({
      rowCount: 1_000_000,
      rowHeight: 36,
      viewportHeight: 828,
      maxPhysicalHeight: 15_000_000,
    });

    const dragToMiddle = reconcileNativeScrollTop({
      geometry,
      currentLogicalScrollTop: 0,
      lastSyncedPhysicalScrollTop: 0,
      actualPhysicalScrollTop: Math.round(geometry.physicalMaxScrollTop * 0.5),
    });
    expect(dragToMiddle.syncedFromNative).toBe(true);
    const midWindow = computeArithmeticRowWindow(
      geometry,
      dragToMiddle.logicalScrollTop,
      dragToMiddle.physicalScrollTop,
      2
    );
    expect(Math.abs(midWindow.visibleFirst - 499_988)).toBeLessThanOrEqual(2);

    const dragToBottom = reconcileNativeScrollTop({
      geometry,
      currentLogicalScrollTop: dragToMiddle.logicalScrollTop,
      lastSyncedPhysicalScrollTop: dragToMiddle.physicalScrollTop,
      actualPhysicalScrollTop: geometry.physicalMaxScrollTop,
    });
    const bottomWindow = computeArithmeticRowWindow(
      geometry,
      dragToBottom.logicalScrollTop,
      dragToBottom.physicalScrollTop,
      2
    );
    expect(bottomWindow.visibleLast).toBe(999_999);
  });

  it('handles keyboard single-row stepping, paging, and jumping to first/last at 1M rows', () => {
    const geometry = computeRowScrollGeometry({
      rowCount: 1_000_000,
      rowHeight: 36,
      viewportHeight: 720, // 恰好 20 行
      maxPhysicalHeight: 15_000_000,
    });

    let activeRow = 500_000;
    let logicalTop = activeRow * 36;

    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'down');
    expect(activeRow).toBe(500_001);
    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'up');
    expect(activeRow).toBe(500_000);
    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'pageDown');
    expect(activeRow).toBe(500_020);
    logicalTop = computeScrollTopToRevealRow(geometry, logicalTop, activeRow);
    expect(computeArithmeticRowWindow(geometry, logicalTop, 0, 0).visibleLast).toBe(500_020);

    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'pageUp');
    expect(activeRow).toBe(500_000);
    logicalTop = computeScrollTopToRevealRow(geometry, logicalTop, activeRow);
    expect(computeArithmeticRowWindow(geometry, logicalTop, 0, 0).visibleFirst).toBe(500_000);

    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'last');
    expect(activeRow).toBe(999_999);
    logicalTop = computeScrollTopToRevealRow(geometry, logicalTop, activeRow);
    expect(logicalTop).toBe(geometry.logicalMaxScrollTop);

    activeRow = stepRowIndexByKeyboard(activeRow, 1_000_000, 720, 36, 'first');
    expect(activeRow).toBe(0);
    logicalTop = computeScrollTopToRevealRow(geometry, logicalTop, activeRow);
    expect(logicalTop).toBe(0);
  });

  it('normalizes wheel delta modes accurately', () => {
    expect(normalizeWheelDeltaY(120, 0, 36, 800)).toBe(120);
    expect(normalizeWheelDeltaY(3, 1, 36, 800)).toBe(108);
    expect(normalizeWheelDeltaY(1, 2, 36, 800)).toBe(800);
    expect(normalizeWheelDeltaY(Number.NaN, 0, 36, 800)).toBe(0);
  });

  it('keeps 100k unscaled and 1M scaled accurately for both 56px and 88px row heights', () => {
    for (const rowHeight of [56, 88] as const) {
      const hundredK = computeRowScrollGeometry({
        rowCount: 100_000,
        rowHeight,
        viewportHeight: 688,
        maxPhysicalHeight: 15_000_000,
      });
      expect(hundredK.isScaled).toBe(false);
      expect(hundredK.physicalTotalHeight).toBe(100_000 * rowHeight);

      const million = computeRowScrollGeometry({
        rowCount: 1_000_000,
        rowHeight,
        viewportHeight: 688,
        maxPhysicalHeight: 15_000_000,
      });
      expect(million.isScaled).toBe(true);
      expect(million.physicalTotalHeight).toBe(15_000_000);

      // 中段每次滚轮前进精确一行，56px 与 88px 下均不跳行。
      let logicalTop = 500_000 * rowHeight;
      for (let i = 1; i <= 15; i += 1) {
        logicalTop = applyWheelLogicalDelta(million, logicalTop, rowHeight);
        const roundedPhysical = Math.round(logicalToPhysicalScrollTop(million, logicalTop));
        const win = computeArithmeticRowWindow(million, logicalTop, roundedPhysical, 2);
        expect(win.visibleFirst).toBe(500_000 + i);
      }
    }
  });
});
