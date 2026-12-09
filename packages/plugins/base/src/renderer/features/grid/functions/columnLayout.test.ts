import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  computeScrollLeftToRevealColumn,
  resolveRowNumberColumnWidth,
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
  it('row-number column keeps its narrowest width up to 4-digit row numbers and widens one step per extra digit', () => {
    // 空表、个位数到 9999 条记录：留白槽 + 最窄行号区，列宽不随记录数跨过 10、100、1000 来回跳。
    expect(resolveRowNumberColumnWidth(0)).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    expect(resolveRowNumberColumnWidth(7)).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    expect(resolveRowNumberColumnWidth(9_999)).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    // 第 5 位起每位加宽同样一档，冻结首列的 sticky 偏移随之后移。
    const fiveDigits = resolveRowNumberColumnWidth(10_000);
    const sixDigits = resolveRowNumberColumnWidth(123_456);
    expect(fiveDigits).toBeGreaterThan(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    expect(resolveRowNumberColumnWidth(99_999)).toBe(fiveDigits);
    expect(sixDigits - fiveDigits).toBe(fiveDigits - BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    const split = splitGridColumns(makeColumns(3), undefined, 0, false, fiveDigits);
    expect(split.rowNumberColumnWidth).toBe(fiveDigits);
    expect(split.frozenLeftOffsets).toEqual([fiveDigits]);
    expect(split.pinnedLeftWidth).toBe(fiveDigits + 180);
  });

  it('splits first column as frozen title column with leading row-number column and non-sticky narrow add column after last data column', () => {
    const columns = makeColumns(100);
    const split = splitGridColumns(columns);
    expect(split.rowNumberColumnWidth).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    expect(split.frozenLeftColumn?.id).toBe('c0');
    expect(split.frozenLeftWidth).toBe(180);
    expect(split.pinnedLeftWidth).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180);
    expect(split.scrollableColumns).toHaveLength(99);
    expect(split.scrollableTotalWidth).toBe(99 * 140);
    expect(split.addColumnWidth).toBe(BASE_GRID_ACTION_COLUMN_WIDTH);
    expect(split.taskColumnWidth).toBe(0);
    expect(split.actionColumnWidth).toBe(BASE_GRID_ACTION_COLUMN_WIDTH);
    expect(split.isActionColumnSticky).toBe(false);
  });

  it('tracks left clip hairline on scroll and keeps right clip disabled when trailing column is non-sticky', () => {
    // 1. 窄表放得下：两侧都不画遮挡细线，行按内容宽排版（铺满视口交给 CSS）。
    const narrow = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 280,
      actionColumnWidth: BASE_GRID_ACTION_COLUMN_WIDTH,
      viewportWidth: 1280,
      scrollLeft: 0,
    });
    expect(narrow.totalContentWidth).toBe(180 + 280 + BASE_GRID_ACTION_COLUMN_WIDTH);
    expect(narrow.hasLeftClip).toBe(false);
    expect(narrow.hasRightClip).toBe(false);

    // 2. 宽表在最左端：不固定右侧列，两侧都不画遮挡细线。
    const wideStart = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: BASE_GRID_ACTION_COLUMN_WIDTH,
      viewportWidth: 1280,
      scrollLeft: 0,
    });
    expect(wideStart.hasLeftClip).toBe(false);
    expect(wideStart.hasRightClip).toBe(false);

    // 3. 宽表在中段：仅左侧冻结列绘制遮挡细线。
    const wideMiddle = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: BASE_GRID_ACTION_COLUMN_WIDTH,
      viewportWidth: 1280,
      scrollLeft: 500,
    });
    expect(wideMiddle.hasLeftClip).toBe(true);
    expect(wideMiddle.hasRightClip).toBe(false);

    // 4. 宽表滚到最右端：右侧「＋」列滚入视口，左侧仍被挡住。
    const wideEnd = computeHorizontalScrollMetrics({
      frozenLeftWidth: 180,
      scrollableTotalWidth: 99 * 140,
      actionColumnWidth: BASE_GRID_ACTION_COLUMN_WIDTH,
      viewportWidth: 1280,
      scrollLeft: wideStart.maxScrollLeft,
    });
    expect(wideEnd.hasLeftClip).toBe(true);
    expect(wideEnd.hasRightClip).toBe(false);
  });

  it('projects frozen title column plus chunk-aligned scrollable columns and tracks full viewport visible columns', () => {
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
      0,
      600,
      0
    );
    // 可视滚动宽 = 600 - 180 = 420px -> 恰好覆盖前 3 个 140px 滚动列（c1, c2, c3）
    expect(visible).toEqual(['c0', 'c1', 'c2', 'c3']);
  });

  it('computes scrollLeft to reveal target columns cleanly without right-sticky occlusion', () => {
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
        actionColumnWidth: 0,
        viewportWidth: 800,
        currentScrollLeft: 300,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(300);

    // 滚向右方不可见列，停在视口右侧边缘
    const scrolledRight = computeScrollLeftToRevealColumn({
      columnIndex: 10,
      columns,
      frozenLeftWidth: split.frozenLeftWidth,
      actionColumnWidth: 0,
      viewportWidth: 800,
      currentScrollLeft: 0,
      maxScrollLeft: metrics.maxScrollLeft,
    });
    // 列 10 右沿 = 180 + 10 * 140 = 1580，需要滚到 1580 - 800 = 780
    expect(scrolledRight).toBe(780);

    // 再向左回到列 2，停在左冻结列右侧边缘
    const scrolledBack = computeScrollLeftToRevealColumn({
      columnIndex: 2,
      columns,
      frozenLeftWidth: split.frozenLeftWidth,
      actionColumnWidth: 0,
      viewportWidth: 800,
      currentScrollLeft: scrolledRight,
      maxScrollLeft: metrics.maxScrollLeft,
    });
    // 列 2 左沿偏移 = 1 * 140 = 140
    expect(scrolledBack).toBe(140);
  });

  it('places narrow add column before task column and sums both into horizontal scroll width', () => {
    const columns = makeColumns(8);
    const split = splitGridColumns(columns, BASE_GRID_ACTION_COLUMN_WIDTH, 368, false);
    expect(split.addColumnWidth).toBe(BASE_GRID_ACTION_COLUMN_WIDTH);
    expect(split.taskColumnWidth).toBe(368);
    expect(split.actionColumnWidth).toBe(BASE_GRID_ACTION_COLUMN_WIDTH + 368);
    expect(split.isActionColumnSticky).toBe(false);

    const metrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: split.frozenLeftWidth,
      scrollableTotalWidth: split.scrollableTotalWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      scrollLeft: 0,
      isActionColumnSticky: false,
    });
    expect(metrics.totalContentWidth).toBe(180 + 7 * 140 + BASE_GRID_ACTION_COLUMN_WIDTH + 368);
    expect(metrics.hasRightClip).toBe(false);

    // 非固定尾部列不扣除视口右侧宽度，相邻滚动列保持完整可见。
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

  it('supports freezing multiple leading columns, computes cumulative sticky offsets, and skips scrolling for frozen columns', () => {
    const columns = makeColumns(12);
    const split = splitGridColumns(
      columns,
      BASE_GRID_ACTION_COLUMN_WIDTH,
      0,
      false,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
      3
    );
    expect(split.frozenLeftColumns.map(c => c.id)).toEqual(['c0', 'c1', 'c2']);
    expect(split.frozenLeftColumn?.id).toBe('c0');
    expect(split.frozenLeftOffsets).toEqual([
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 180 + 140,
    ]);
    expect(split.frozenLeftWidth).toBe(180 + 140 + 140);
    expect(split.pinnedLeftWidth).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH + 460);
    expect(split.scrollableColumns.map(c => c.id)).toEqual([
      'c3',
      'c4',
      'c5',
      'c6',
      'c7',
      'c8',
      'c9',
      'c10',
      'c11',
    ]);

    // 冻结数超出列总数时钳制到总列数
    const clamped = splitGridColumns(columns, BASE_GRID_ACTION_COLUMN_WIDTH, 0, false, 40, 99);
    expect(clamped.frozenLeftColumns).toHaveLength(12);
    expect(clamped.scrollableColumns).toHaveLength(0);

    // 列投影和可见列都包含全部冻结列
    const projected = collectProjectedColumnIds(
      split.frozenLeftColumns,
      split.scrollableColumns,
      [0, 1],
      4
    );
    expect(projected).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']);

    const visible = collectVisibleColumnIds(
      split.frozenLeftColumns,
      split.scrollableColumns,
      split.pinnedLeftWidth,
      0,
      780,
      0
    );
    // 可视滚动宽 = 780 - 500 = 280px -> c3, c4
    expect(visible).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);

    const metrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: split.pinnedLeftWidth,
      scrollableTotalWidth: split.scrollableTotalWidth,
      actionColumnWidth: split.actionColumnWidth,
      viewportWidth: 800,
      scrollLeft: 0,
    });
    // 冻结区内的第 2、3 列（索引 1、2）无需横向滚动
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 2,
        columns,
        frozenLeftWidth: split.pinnedLeftWidth,
        frozenColumnCount: 3,
        actionColumnWidth: 0,
        viewportWidth: 800,
        currentScrollLeft: 260,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(260);
    // 第 4 列（索引 3，滚动区首列）滚回左沿对齐 0
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 3,
        columns,
        frozenLeftWidth: split.pinnedLeftWidth,
        frozenColumnCount: 3,
        actionColumnWidth: 0,
        viewportWidth: 800,
        currentScrollLeft: 260,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(0);
  });
});
