import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../../grid';
import {
  buildBoardLanes,
  computeBoardCardSlotPitch,
  computeBoardIntraLaneAfterRowId,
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

  it('always places empty-value lane first followed by all declared options including zero-count lanes', () => {
    const groupCol = resolveBoardGroupColumn(COLUMNS, 'c2')!;
    const lanes = buildBoardLanes(groupCol, [
      { key: 'st_doing', count: 12 },
      { key: null, count: 3 },
    ]);
    expect(lanes.map(l => [l.key, l.isEmpty, l.count])).toEqual([
      [null, true, 3],
      ['st_todo', false, 0],
      ['st_doing', false, 12],
      ['st_done', false, 0],
    ]);
  });

  it('resolves configurable card columns excluding title and grouping column and computes slot pitch', () => {
    expect(resolveBoardCardColumns(COLUMNS, 'c2').map(c => c.id)).toEqual(['c1', 'c3', 'c4']);
    expect(resolveBoardCardColumns(COLUMNS, 'c2', ['c0', 'c2', 'c5', 'c3', 'c5']).map(c => c.id)).toEqual([
      'c5',
      'c3',
    ]);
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
});
