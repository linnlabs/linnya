import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  computeScrollLeftToRevealColumn,
  splitGridColumns,
} from './columnLayout';

function makeColumns(count: number): BaseGridColumn[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    label: `列 ${index}`,
    type: index > 0 && index % 2 === 1 ? 'number' : 'text',
    width: index === 0 ? 180 : 140,
  }));
}

describe('columnLayout', () => {
  it('splits first column as frozen title column and keeps remaining columns scrollable', () => {
    const columns = makeColumns(100);
    const split = splitGridColumns(columns);
    expect(split.frozenLeftColumn?.id).toBe('c0');
    expect(split.frozenLeftWidth).toBe(180);
    expect(split.scrollableColumns).toHaveLength(99);
    expect(split.scrollableTotalWidth).toBe(99 * 140);
    expect(split.actionColumnWidth).toBe(BASE_GRID_ACTION_COLUMN_WIDTH);
  });

  it('shows horizontal clip hairlines only on sides where scrolled content is hidden', () => {
    // 1. 窄表放得下：两侧都不画遮挡细线，行宽撑满视口。
    const narrow = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 280,
      actionColumnWidth: 72,
      viewportWidth: 1280,
      scrollLeft: 0,
    });
    expect(narrow.renderedRowWidth).toBe(1280);
    expect(narrow.hasLeftClip).toBe(false);
    expect(narrow.hasRightClip).toBe(false);

    // 2. 宽表在最左端：只有右侧有内容被挡住。
    const wideStart = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: 72,
      viewportWidth: 1280,
      scrollLeft: 0,
    });
    expect(wideStart.hasLeftClip).toBe(false);
    expect(wideStart.hasRightClip).toBe(true);

    // 3. 宽表在中段：左右两侧都被挡住。
    const wideMiddle = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: 72,
      viewportWidth: 1280,
      scrollLeft: 500,
    });
    expect(wideMiddle.hasLeftClip).toBe(true);
    expect(wideMiddle.hasRightClip).toBe(true);

    // 4. 宽表滚到最右端：只有左侧被挡住。
    const wideEnd = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: 72,
      viewportWidth: 1280,
      scrollLeft: wideStart.maxScrollLeft,
    });
    expect(wideEnd.hasLeftClip).toBe(true);
    expect(wideEnd.hasRightClip).toBe(false);
  });

  it('projects frozen title column plus chunk-aligned scrollable columns and tracks visible columns separately', () => {
    const split = splitGridColumns(makeColumns(100));
    const projected = collectProjectedColumnIds(
      split.frozenLeftColumn,
      split.scrollableColumns,
      [10, 11, 12],
      8
    );
    // 索引 10..12 落在第 2 个 8 列块（8..15），映射到数据列 c9..c16
    expect(projected).toEqual(['c0', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16']);

    const visible = collectVisibleColumnIds(
      split.frozenLeftColumn,
      split.scrollableColumns,
      split.frozenLeftWidth,
      split.actionColumnWidth,
      600,
      0
    );
    // 可视滚动宽 = 600 - 180 - 72 = 348px -> 覆盖前 3 个 140px 滚动列（c1, c2, c3）
    expect(visible).toEqual(['c0', 'c1', 'c2', 'c3']);
  });

  it('computes scrollLeft to reveal target columns clear of both frozen edges', () => {
    const columns = makeColumns(20);
    const split = splitGridColumns(columns);
    const metrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: split.frozenLeftWidth,
      scrollableTotalWidth: split.scrollableTotalWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      scrollLeft: 0,
    });

    // 冻结首列无需滚动
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 0,
        columns,
        frozenLeftWidth: split.frozenLeftWidth,
        actionColumnWidth: split.actionColumnWidth,
        viewportWidth: 800,
        currentScrollLeft: 300,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(300);

    // 滚向右方不可见列，停在右操作列左侧边缘
    const scrolledRight = computeScrollLeftToRevealColumn({
      columnIndex: 10,
      columns,
      frozenLeftWidth: split.frozenLeftWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      currentScrollLeft: 0,
      maxScrollLeft: metrics.maxScrollLeft,
    });
    // 列 10 右沿 = 180 + 10 * 140 = 1580，需要滚到 1580 - (800 - 72) = 852
    expect(scrolledRight).toBe(852);

    // 再向左回到列 2，停在左冻结列右侧边缘
    const scrolledBack = computeScrollLeftToRevealColumn({
      columnIndex: 2,
      columns,
      frozenLeftWidth: split.frozenLeftWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      currentScrollLeft: scrolledRight,
      maxScrollLeft: metrics.maxScrollLeft,
    });
    // 列 2 左沿偏移 = 1 * 140 = 140
    expect(scrolledBack).toBe(140);
  });

  it('non-sticky task column reserves horizontal scroll width without right clip or viewport occlusion', () => {
    const columns = makeColumns(8);
    const split = splitGridColumns(columns, 344, false);
    expect(split.isActionColumnSticky).toBe(false);

    const metrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: split.frozenLeftWidth,
      scrollableTotalWidth: split.scrollableTotalWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      scrollLeft: 0,
      isActionColumnSticky: false,
    });
    expect(metrics.totalContentWidth).toBe(180 + 7 * 140 + 344);
    expect(metrics.hasRightClip).toBe(false);

    // 非固定任务列不扣除视口右侧 344px，相邻滚动列保持完整可见。
    const visibleWithoutSticky = collectVisibleColumnIds(
      split.frozenLeftColumn,
      split.scrollableColumns,
      split.frozenLeftWidth,
      0,
      800,
      0
    );
    expect(visibleWithoutSticky).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
  });
});
