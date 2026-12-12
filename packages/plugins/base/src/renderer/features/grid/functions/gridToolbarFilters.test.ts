import type { BaseFilter } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  TOOLBAR_FILTER_ALL_VALUE,
  applyToolbarDateTimeFilterSelection,
  applyToolbarFilterMenuSelection,
  buildToolbarFilterView,
  buildToolbarGroupMenu,
  resolveDateTimeComparisonSelection,
} from './gridToolbarFilters';

const SAMPLE_COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c_title', label: '任务标题', type: 'text', width: 180 },
  { id: 'c_budget', label: '预算', type: 'number', width: 110 },
  {
    id: 'c_status',
    label: '状态',
    type: 'status',
    width: 120,
    options: [
      { id: 'st_todo', name: '待办', category: 'todo' },
      { id: 'st_doing', name: '进行中', category: 'doing' },
    ],
  },
  {
    id: 'c_tags',
    label: '标签',
    type: 'multi_select',
    width: 140,
    options: [
      { id: 'tg_a', name: '重点' },
      { id: 'tg_b', name: '审校' },
    ],
  },
  { id: 'c_done', label: '已审核', type: 'checkbox', width: 80 },
  { id: 'c_rel', label: '关联', type: 'relation', width: 160 },
  { id: 'c_img', label: '图片', type: 'image', width: 120 },
  { id: 'c_actor', label: '交给谁', type: 'assignee', width: 120 },
  { id: 'c_sched', label: '周期', type: 'recurrence', width: 140 },
];

describe('gridToolbarFilters', () => {
  it('maps discrete columns to FilterMenu models and projects non-menu conditions to FilterConditionChip', () => {
    const filter: BaseFilter = {
      kind: 'all',
      terms: [
        { kind: 'equals', fieldId: 'c_status', value: 'st_doing' },
        { kind: 'contains', fieldId: 'c_title', value: '关键帧' },
        { kind: 'any', terms: [{ kind: 'gt', fieldId: 'c_budget', value: 100 }] },
      ],
    };

    const view = buildToolbarFilterView(SAMPLE_COLUMNS, filter);
    expect(view.menus.map(m => m.column.id)).toEqual(['c_status', 'c_tags', 'c_done', 'c_sched']);
    expect(view.menus[0].valueText).toBe('进行中');
    expect(view.menus[0].activeText).toBe('状态：进行中');
    expect(view.menus[0].boundTermIndex).toBe(0);
    expect(view.menus[1].valueText).toBeNull();
    expect(view.menus[2].valueText).toBeNull();
    expect(view.menus[3].options.map(opt => opt.text)).toEqual([
      '全部',
      '为空',
      '不为空',
      '早于',
      '晚于',
      '已到期',
    ]);

    // 文本 contains 与嵌套组条件无法由 FilterMenu 编辑，以 FilterConditionChip 呈现供查看与清除。
    expect(view.chips).toHaveLength(2);
    expect(view.chips[0]).toMatchObject({ termIndex: 1 });
    expect(view.chips[0].text).toContain('关键帧');
    expect(view.chips[1]).toMatchObject({ termIndex: 2 });
    expect(view.chips[1].text).toContain('100');
  });

  it('applies FilterMenu selection and clearing onto BaseFilter without disturbing other terms', () => {
    const initial: BaseFilter = {
      kind: 'all',
      terms: [{ kind: 'contains', fieldId: 'c_title', value: '大纲' }],
    };

    const statusCol = SAMPLE_COLUMNS[2];
    const tagsCol = SAMPLE_COLUMNS[3];
    const checkCol = SAMPLE_COLUMNS[4];

    const withStatus = applyToolbarFilterMenuSelection(initial, statusCol, 'opt:st_todo', null);
    expect(withStatus.terms).toEqual([
      { kind: 'contains', fieldId: 'c_title', value: '大纲' },
      { kind: 'equals', fieldId: 'c_status', value: 'st_todo' },
    ]);

    const withTags = applyToolbarFilterMenuSelection(withStatus, tagsCol, 'opt:tg_a', null);
    expect(withTags.terms[2]).toEqual({ kind: 'any_of', fieldId: 'c_tags', optionIds: ['tg_a'] });

    const withCheck = applyToolbarFilterMenuSelection(withTags, checkCol, 'bool:true', null);
    expect(withCheck.terms[3]).toEqual({ kind: 'checked', fieldId: 'c_done', value: true });

    const clearedStatus = applyToolbarFilterMenuSelection(
      withCheck,
      statusCol,
      TOOLBAR_FILTER_ALL_VALUE,
      1
    );
    expect(clearedStatus.terms).toHaveLength(3);
    expect(clearedStatus.terms.some(t => !('terms' in t) && t.fieldId === 'c_status')).toBe(false);
  });

  it('supports recurrence filter options (empty, not_empty, lt, gt with Unix ms, due without input)', () => {
    const schedCol = SAMPLE_COLUMNS[8];
    expect(resolveDateTimeComparisonSelection(schedCol, 'op:lt')).toBe('lt');
    expect(resolveDateTimeComparisonSelection(schedCol, 'op:gt')).toBe('gt');
    expect(resolveDateTimeComparisonSelection(schedCol, 'op:due')).toBeNull();

    const fixedNow = 1_796_000_000_000;
    const dueFilter = applyToolbarFilterMenuSelection(undefined, schedCol, 'op:due', null, fixedNow);
    expect(dueFilter.terms).toEqual([{ kind: 'due', fieldId: 'c_sched', asOf: fixedNow }]);
    const dueView = buildToolbarFilterView(SAMPLE_COLUMNS, dueFilter);
    const schedMenuDue = dueView.menus.find(m => m.column.id === 'c_sched')!;
    expect(schedMenuDue.activeText).toBe('周期：已到期');
    expect(dueView.chips).toHaveLength(0);

    const targetMs = new Date(2026, 11, 15, 14, 0, 0, 0).getTime();
    const beforeFilter = applyToolbarDateTimeFilterSelection(
      dueFilter,
      schedCol,
      'lt',
      targetMs,
      schedMenuDue.boundTermIndex
    );
    expect(beforeFilter.terms).toEqual([{ kind: 'lt', fieldId: 'c_sched', value: targetMs }]);
    const beforeView = buildToolbarFilterView(SAMPLE_COLUMNS, beforeFilter);
    const schedMenuBefore = beforeView.menus.find(m => m.column.id === 'c_sched')!;
    expect(schedMenuBefore.activeText).toBe('周期：早于 2026-12-15 14:00');
    expect(schedMenuBefore.activeTimestampMs).toBe(targetMs);
  });

  it('builds group FilterMenu strictly from shared query capabilities (includes relation, excludes recurrence)', () => {
    const model = buildToolbarGroupMenu(SAMPLE_COLUMNS, { columnId: 'c_status' });
    expect(model.valueText).toBe('状态');
    expect(model.activeText).toBe('分组：状态');
    const optionIds = model.options.map(opt => opt.value);
    expect(optionIds).toContain('c_status');
    expect(optionIds).toContain('c_tags');
    expect(optionIds).toContain('c_rel');
    expect(optionIds).not.toContain('c_img');
    expect(optionIds).not.toContain('c_actor');
    expect(optionIds).not.toContain('c_sched');
  });
});
