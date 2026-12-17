import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../../grid';
import type { BaseBoardSelectableColumn } from '../definitions/boardTypes';
import {
  buildBoardLanes,
  computeBoardCardHeightForFields,
  computeBoardCardSlotPitch,
  computeBoardIntraLaneAfterRowId,
  computeBoardLaneDynamicWindow,
  listBoardGroupableColumns,
  resolveBoardCardColumns,
  resolveBoardGroupColumn,
} from './boardModel';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '任务标题', type: 'text', width: 180 },
  { id: 'c1', label: '预算', type: 'number', width: 110 },
  {
    id: 'c2',
    label: '状态',
    type: 'status',
    width: 120,
    options: [
      { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
      { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
      { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
    ],
  },
  {
    id: 'c3',
    label: '优先级',
    type: 'select',
    width: 110,
    options: [
      { id: 'p_hi', name: '高优', color: 'red' },
      { id: 'p_lo', name: '低优', color: 'gray' },
    ],
  },
  { id: 'c4', label: '标签', type: 'multi_select', width: 140 },
  { id: 'c5', label: '截止日期', type: 'date', width: 120 },
];

describe('boardModel', () => {
  it('only allows select and status columns for board grouping and prefers status by default', () => {
    expect(listBoardGroupableColumns(COLUMNS).map(c => c.id)).toEqual(['c2', 'c3']);
    expect(resolveBoardGroupColumn(COLUMNS, undefined)?.id).toBe('c2');
    expect(resolveBoardGroupColumn(COLUMNS, 'c3')?.id).toBe('c3');
    expect(resolveBoardGroupColumn(COLUMNS, 'c4')?.id).toBe('c2');
  });

  it('places all declared options first including zero-count lanes and places empty-value lane last', () => {
    const groupCol = resolveBoardGroupColumn(COLUMNS, 'c2')!;
    const lanes = buildBoardLanes(groupCol, [
      { key: 'st_doing', count: 12 },
      { key: null, count: 3 },
    ]);
    expect(lanes.map(l => [l.key, l.isEmpty, l.count])).toEqual([
      ['st_todo', false, 0],
      ['st_doing', false, 12],
      ['st_done', false, 0],
      [null, true, 3],
    ]);
  });

  it('resolves configurable card columns excluding title and grouping column and computes slot pitch', () => {
    expect(resolveBoardCardColumns(COLUMNS, 'c0', 'c2').map(c => c.id)).toEqual(['c1', 'c3', 'c4']);
    expect(
      resolveBoardCardColumns(COLUMNS, 'c0', 'c2', ['c0', 'c2', 'c5', 'c3', 'c5']).map(c => c.id)
    ).toEqual(['c5', 'c3']);
    const pitch = computeBoardCardSlotPitch(3);
    expect(pitch.slotPitch).toBeGreaterThan(pitch.cardHeight);
  });

  it('computes afterRowId for intra-lane manual reorder', () => {
    const ids = ['r0', 'r1', 'r2', 'r3'];
    expect(
      computeBoardIntraLaneAfterRowId({
        draggedRowId: 'r2',
        targetIndex: 0,
        placement: 'before',
        getRowIdAt: i => ids[i],
      })
    ).toBeNull();
    expect(
      computeBoardIntraLaneAfterRowId({
        draggedRowId: 'r0',
        targetIndex: 2,
        placement: 'after',
        getRowIdAt: i => ids[i],
      })
    ).toBe('r2');
  });

  it('sizes board cards per actual non-empty field count so empty fields reserve zero height', () => {
    const emptyHeight = computeBoardCardHeightForFields(0, false);
    const twoFieldsHeight = computeBoardCardHeightForFields(2, false);
    const fullOverflowHeight = computeBoardCardHeightForFields(6, true);
    expect(emptyHeight).toBe(50);
    expect(twoFieldsHeight).toBeGreaterThan(emptyHeight);
    expect(fullOverflowHeight).toBeGreaterThan(twoFieldsHeight);

    const measured = new Map<number, number>([
      [0, fullOverflowHeight],
      [1, emptyHeight],
      [2, twoFieldsHeight],
    ]);
    const win = computeBoardLaneDynamicWindow({
      totalCount: 3,
      defaultCardHeight: twoFieldsHeight,
      measuredHeights: measured,
      viewportHeight: 600,
      scrollTop: 0,
    });
    expect(win.slots.map(s => s.cardHeight)).toEqual([
      fullOverflowHeight,
      emptyHeight,
      twoFieldsHeight,
    ]);
    expect(win.slots[0].top).toBe(0);
    expect(win.slots[1].top).toBe(fullOverflowHeight + 8);
    expect(win.slots[2].top).toBe(fullOverflowHeight + 8 + emptyHeight + 8);
  });

  it('gives status lanes without a category a neutral icon instead of the todo circle', () => {
    const column: BaseBoardSelectableColumn = {
      id: 's',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'triage', name: '待分诊', category: 'triage' },
        { id: 'ready', name: '可开工', category: 'todo' },
        { id: 'paused', name: '暂停' },
      ],
    };
    const lanes = buildBoardLanes(column, [{ key: 'gone', count: 1 }]);
    expect(lanes.map(l => [l.key, l.statusCategory])).toEqual([
      ['triage', 'triage'],
      ['ready', 'todo'],
      ['paused', 'none'],
      // 选项已删除、只剩旧值的泳道同样不知道类别。
      ['gone', 'none'],
      [null, null],
    ]);
  });
});
