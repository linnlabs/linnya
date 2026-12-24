import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  BASE_GRID_ACTION_COLUMN_WIDTH,
  BASE_GRID_MIN_SCROLLABLE_VIEWPORT_WIDTH,
  BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
  collectProjectedColumnIds,
  collectVisibleColumnIds,
  computeHorizontalScrollMetrics,
  computeScrollLeftToRevealColumn,
  resolveEffectiveFrozenColumnCount,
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
    // 空表、个位数到 9999 条记录：保持最窄宽度，列宽不随记录数跨过 10、100、1000 来回跳。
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

  it('caps effective frozen columns to viewport width while keeping at least 200px scrollable area and restores when widened', () => {
    const columns = makeColumns(8); // c0=180, c1..c7=140
    // 视口宽 600，行号 52，至少留 200 给滚动区 -> 冻结数据列预算 = 600 - 52 - 200 = 348
    // c0(180) + c1(140) = 320 <= 348；再加 c2(140) = 460 > 348 -> 实际只固定前 2 列
    expect(
      resolveEffectiveFrozenColumnCount({
        columns,
        requestedFrozenCount: 6,
        rowNumberColumnWidth: BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
        viewportWidth: 600,
      })
    ).toBe(2);

    const narrowSplit = splitGridColumns(
      columns,
      BASE_GRID_ACTION_COLUMN_WIDTH,
      0,
      false,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
      6,
      600
    );
    expect(narrowSplit.frozenLeftColumns.map(c => c.id)).toEqual(['c0', 'c1']);
    // 放不下的列按原顺序进入可滚动区
    expect(narrowSplit.scrollableColumns.map(c => c.id)).toEqual([
      'c2',
      'c3',
      'c4',
      'c5',
      'c6',
      'c7',
    ]);
    expect(600 - narrowSplit.pinnedLeftWidth).toBeGreaterThanOrEqual(
      BASE_GRID_MIN_SCROLLABLE_VIEWPORT_WIDTH
    );

    // 键盘移动到被收进滚动区的 c2（原在保存的 6 列冻结内）时，能滚回可见左沿
    const narrowMetrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: narrowSplit.pinnedLeftWidth,
      scrollableTotalWidth: narrowSplit.scrollableTotalWidth,
      actionColumnWidth: narrowSplit.actionColumnWidth,
      viewportWidth: 600,
      scrollLeft: 0,
    });
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 2,
        columns,
        frozenLeftWidth: narrowSplit.pinnedLeftWidth,
        frozenColumnCount: narrowSplit.frozenLeftColumns.length,
        actionColumnWidth: 0,
        viewportWidth: 600,
        currentScrollLeft: 260,
        maxScrollLeft: narrowMetrics.maxScrollLeft,
      })
    ).toBe(0);

    // 视口拉宽到 1200（预算 = 1200 - 52 - 200 = 948 >= 180 + 5*140 = 880），保存的 6 列自动全部恢复冻结
    const wideSplit = splitGridColumns(
      columns,
      BASE_GRID_ACTION_COLUMN_WIDTH,
      0,
      false,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
      6,
      1200
    );
    expect(wideSplit.frozenLeftColumns.map(c => c.id)).toEqual([
      'c0',
      'c1',
      'c2',
      'c3',
      'c4',
      'c5',
    ]);
    expect(wideSplit.scrollableColumns.map(c => c.id)).toEqual(['c6', 'c7']);
  });

  it('keeps only the row-number column pinned when viewport cannot fit even the title column plus 200px scrollable room', () => {
    const columns = makeColumns(5); // c0=180, c1..c4=140
    // 视口宽 400，行号 52，至少留 200 -> 冻结数据列预算 = 148 < 180 -> 实际固定 0 数据列
    const ultraNarrowSplit = splitGridColumns(
      columns,
      BASE_GRID_ACTION_COLUMN_WIDTH,
      0,
      false,
      BASE_GRID_ROW_NUMBER_COLUMN_WIDTH,
      3,
      400
    );
    expect(ultraNarrowSplit.frozenLeftColumns).toEqual([]);
    expect(ultraNarrowSplit.frozenLeftColumn).toBeNull();
    expect(ultraNarrowSplit.frozenLeftOffsets).toEqual([]);
    expect(ultraNarrowSplit.frozenLeftWidth).toBe(0);
    expect(ultraNarrowSplit.pinnedLeftWidth).toBe(BASE_GRID_ROW_NUMBER_COLUMN_WIDTH);
    expect(ultraNarrowSplit.scrollableColumns.map(c => c.id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);

    const metrics = computeHorizontalScrollMetrics({
      frozenLeftWidth: ultraNarrowSplit.pinnedLeftWidth,
      scrollableTotalWidth: ultraNarrowSplit.scrollableTotalWidth,
      actionColumnWidth: ultraNarrowSplit.actionColumnWidth,
      viewportWidth: 400,
      scrollLeft: 0,
    });
    // 标题列 c0 进入滚动区后，键盘回到第 0 列应滚回 0，不能当作冻结列跳过
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 0,
        columns,
        frozenLeftWidth: ultraNarrowSplit.pinnedLeftWidth,
        frozenColumnCount: 0,
        actionColumnWidth: 0,
        viewportWidth: 400,
        currentScrollLeft: 240,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(0);
    // c1 位于 c0(180) 之后，左沿为 pinnedLeftWidth + 180；从 scrollLeft=260 回到 c1 应滚到 180
    expect(
      computeScrollLeftToRevealColumn({
        columnIndex: 1,
        columns,
        frozenLeftWidth: ultraNarrowSplit.pinnedLeftWidth,
        frozenColumnCount: 0,
        actionColumnWidth: 0,
        viewportWidth: 400,
        currentScrollLeft: 260,
        maxScrollLeft: metrics.maxScrollLeft,
      })
    ).toBe(180);
  });
});
