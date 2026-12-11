import { describe, expect, it } from 'vitest';
import {
  createEmptySelectionState,
  extendSelectionTo,
  getSelectionBounds,
  hydrateSelectionRowIds,
  isCellSelected,
  moveSelectionByKeyboard,
  reconcileSelectionAfterLocate,
  selectAllCells,
  selectSingleCell,
} from './gridSelection';
import { buildGroupSections, serializeGroupKey } from './gridGrouping';
import { createFlatRowAxis, createGroupedRowAxis } from './gridRowAxis';

const COLUMNS = ['c0', 'c1', 'c2', 'c3'] as const;

describe('gridSelection', () => {
  it('navigates with arrow keys, Tab wrap, Home/End, and Ctrl+Home/End across 1M rows', () => {
    const resolveRowId = (rowIndex: number) => `r${rowIndex}`;
    const rowAxis = createFlatRowAxis(1_000_000);
    let state = selectSingleCell({ rowId: 'r0', columnId: 'c0', rowIndex: 0, columnIndex: 0 });

    // Tab 横移并在行尾自动换行到下一行首格
    for (let step = 0; step < 4; step += 1) {
      const moved = moveSelectionByKeyboard({
        state,
        key: 'Tab',
        shiftKey: false,
        primaryModKey: false,
        rowAxis,
        columnIds: COLUMNS,
        viewportHeight: 720,
        rowHeight: 36,
        resolveRowId,
      });
      expect(moved.handled).toBe(true);
      state = moved.state;
    }
    expect(state.active).toEqual({ rowId: 'r1', columnId: 'c0', rowIndex: 1, columnIndex: 0 });

    // Shift+Tab 回到上一行末格
    const tabBack = moveSelectionByKeyboard({
      state,
      key: 'Tab',
      shiftKey: true,
      primaryModKey: false,
      rowAxis,
      columnIds: COLUMNS,
      viewportHeight: 720,
      rowHeight: 36,
      resolveRowId,
    });
    expect(tabBack.state.active).toEqual({
      rowId: 'r0',
      columnId: 'c3',
      rowIndex: 0,
      columnIndex: 3,
    });

    // Home / End 行内首尾
    const toHome = moveSelectionByKeyboard({
      state: tabBack.state,
      key: 'Home',
      shiftKey: false,
      primaryModKey: false,
      rowAxis,
      columnIds: COLUMNS,
      viewportHeight: 720,
      rowHeight: 36,
      resolveRowId,
    });
    expect(toHome.state.active?.columnId).toBe('c0');
    expect(toHome.state.active?.rowIndex).toBe(0);

    // Ctrl+End 到百万行末格
    const toTableEnd = moveSelectionByKeyboard({
      state: toHome.state,
      key: 'End',
      shiftKey: false,
      primaryModKey: true,
      rowAxis,
      columnIds: COLUMNS,
      viewportHeight: 720,
      rowHeight: 36,
      resolveRowId,
    });
    expect(toTableEnd.state.active).toEqual({
      rowId: 'r999999',
      columnId: 'c3',
      rowIndex: 999_999,
      columnIndex: 3,
    });

    // 表尾格按 Tab 放行焦点移出网格，不锁死键盘
    const exitTail = moveSelectionByKeyboard({
      state: toTableEnd.state,
      key: 'Tab',
      shiftKey: false,
      primaryModKey: false,
      rowAxis,
      columnIds: COLUMNS,
      viewportHeight: 720,
      rowHeight: 36,
      resolveRowId,
    });
    expect(exitTail.handled).toBe(false);
  });

  it.each(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])(
    'starts a grouped grid selection at the first data cell on %s',
    key => {
      const moved = moveSelectionByKeyboard({
        state: createEmptySelectionState(),
        key,
        shiftKey: false,
        primaryModKey: false,
        // 第一组为空：扁平行 0 是空组头，1 是第二组组头，2 才是第一条数据。
        rowAxis: createGroupedRowAxis(buildGroupSections(
          [{ key: 'a', count: 0 }, { key: 'b', count: 3 }],
          new Set()
        ).sections),
        columnIds: COLUMNS,
        viewportHeight: 720,
        rowHeight: 36,
        resolveRowId: index => `r${index}`,
      });
      expect(moved.state.active).toEqual({ rowId: 'r2', rowIndex: 2, columnId: 'c0', columnIndex: 0 });
      expect(moved.revealRowIndex).toBe(2);
    }
  );

  describe('grouped grid keeps keyboard moves on data rows', () => {
    // 扁平行：0 组头 A，1–3 A 的数据，4 组头 B（折叠，两条记录不占行），5 组头 C，6–7 C 的数据。
    const { sections } = buildGroupSections(
      [{ key: 'A', count: 3 }, { key: 'B', count: 2 }, { key: 'C', count: 2 }],
      new Set([serializeGroupKey('B')])
    );
    const rowAxis = createGroupedRowAxis(sections);
    const at = (rowIndex: number, columnIndex = 0) => selectSingleCell({
      rowId: `r${rowIndex}`, columnId: COLUMNS[columnIndex], rowIndex, columnIndex,
    });
    const press = (
      state: ReturnType<typeof at>,
      key: string,
      modifiers: { shiftKey?: boolean; primaryModKey?: boolean; viewportHeight?: number } = {}
    ) => moveSelectionByKeyboard({
      state,
      key,
      shiftKey: modifiers.shiftKey ?? false,
      primaryModKey: modifiers.primaryModKey ?? false,
      rowAxis,
      columnIds: COLUMNS,
      viewportHeight: modifiers.viewportHeight ?? 720,
      rowHeight: 36,
      resolveRowId: index => `r${index}`,
    });

    it('steps over the group header and the collapsed group in both directions', () => {
      expect(press(at(3), 'ArrowDown').state.active?.rowIndex).toBe(6);
      expect(press(at(6), 'ArrowUp').state.active?.rowIndex).toBe(3);
      expect(press(at(1), 'ArrowUp').state.active?.rowIndex).toBe(1);
      expect(press(at(7), 'ArrowDown').state.active?.rowIndex).toBe(7);
    });

    it('extends a Shift range across groups with the anchor kept in place', () => {
      const moved = press(at(3, 1), 'ArrowDown', { shiftKey: true });
      expect(moved.state.anchor?.rowIndex).toBe(3);
      expect(moved.state.focus).toEqual({ rowId: 'r6', columnId: 'c1', rowIndex: 6, columnIndex: 1 });
      expect(moved.revealRowIndex).toBe(6);
    });

    it('lands Cmd+Up/Down, PageUp/Down and Tab wrap on data rows', () => {
      expect(press(at(6), 'ArrowUp', { primaryModKey: true }).state.active?.rowIndex).toBe(1);
      expect(press(at(1), 'ArrowDown', { primaryModKey: true }).state.active?.rowIndex).toBe(7);
      // 视口两行：一页是两条数据行，从 A 的第二条翻到 C 的第一条。
      expect(press(at(2), 'PageDown', { viewportHeight: 72 }).state.active?.rowIndex).toBe(6);
      expect(press(at(6), 'PageUp', { viewportHeight: 72 }).state.active?.rowIndex).toBe(2);
      expect(press(at(3, 3), 'Tab').state.active).toEqual({ rowId: 'r6', columnId: 'c0', rowIndex: 6, columnIndex: 0 });
      expect(press(at(6, 0), 'Tab', { shiftKey: true }).state.active).toEqual({
        rowId: 'r3', columnId: 'c3', rowIndex: 3, columnIndex: 3,
      });
    });
  });

  it('maintains cross-window Shift range selection by stable rowId and columnId without mounted DOM', () => {
    // 起点在首屏 r5/c1，然后跨过数十万未加载行 Shift 扩选到 r500010/c2
    let state = selectSingleCell({ rowId: 'r5', columnId: 'c1', rowIndex: 5, columnIndex: 1 });
    state = extendSelectionTo(state, {
      rowId: null, // 模拟目标窗口尚未到货
      columnId: 'c2',
      rowIndex: 500_010,
      columnIndex: 2,
    });

    // 数据到货后回填稳定 rowId
    state = hydrateSelectionRowIds(state, index => (index === 500_010 ? 'r500010' : null));
    expect(state.anchor?.rowId).toBe('r5');
    expect(state.focus?.rowId).toBe('r500010');

    const bounds = getSelectionBounds(state, COLUMNS);
    expect(bounds).toMatchObject({
      startRow: 5,
      endRow: 500_010,
      startCol: 1,
      endCol: 2,
      rowCount: 500_006,
      colCount: 2,
      anchorRowId: 'r5',
      anchorColumnId: 'c1',
      focusRowId: 'r500010',
      focusColumnId: 'c2',
    });

    // 即使首行 r5 的 DOM 早已回收，中段和首尾格的选中判定仍然准确。
    expect(isCellSelected(state, 5, 'r5', 'c1', 1, bounds)).toBe(true);
    expect(isCellSelected(state, 250_000, 'r250000', 'c2', 2, bounds)).toBe(true);
    expect(isCellSelected(state, 250_000, 'r250000', 'c0', 0, bounds)).toBe(false);
    expect(isCellSelected(state, 500_011, 'r500011', 'c1', 1, bounds)).toBe(false);
  });

  it('tracks active cell by stable rowId after sort/locate moves it to a new index', () => {
    const initial = selectSingleCell({ rowId: 'r10', columnId: 'c2', rowIndex: 10, columnIndex: 2 });
    const located = new Map<string, number | null>([['r10', 42]]);

    // 列顺序发生变化后依然按稳定 columnId 跟随。
    const reorderedColumns = ['c0', 'c2', 'c1', 'c3'];
    const reconciled = reconcileSelectionAfterLocate(initial, ({ rowId }) => rowId ? located.get(rowId) : undefined, 100, reorderedColumns);
    expect(reconciled.active).toEqual({
      rowId: 'r10',
      columnId: 'c2',
      rowIndex: 42,
      columnIndex: 1,
    });

    // 活动行离开当前视图时，焦点落在可解释的相邻行并清空失效 ID。
    const removed = reconcileSelectionAfterLocate(
      reconciled,
      ({ rowId }) => rowId === 'r10' ? null : undefined,
      30,
      reorderedColumns
    );
    expect(removed.active).toEqual({
      rowId: null,
      columnId: 'c2',
      rowIndex: 29,
      columnIndex: 1,
    });
    expect(createEmptySelectionState().active).toBeNull();
  });

  it('selects the entire view including unloaded rows on Cmd/Ctrl+A', () => {
    const start = selectSingleCell({ rowId: 'r2', columnId: 'c1', rowIndex: 2, columnIndex: 1 });
    const all = selectAllCells({
      state: start,
      rowCount: 100_000,
      columnIds: COLUMNS,
      resolveRowId: idx => (idx < 200 ? `r${idx}` : null),
    });
    const bounds = getSelectionBounds(all, COLUMNS);
    expect(bounds).toMatchObject({
      startRow: 0,
      endRow: 99_999,
      startCol: 0,
      endCol: 3,
      rowCount: 100_000,
      colCount: 4,
    });
    expect(all.active).toEqual(start.active);
    expect(isCellSelected(all, 50_000, null, 'c2', 2, bounds)).toBe(true);
  });
});
