import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  MAX_VIEW_SORTS,
  buildBaseViewOrder,
  countFilterConditions,
  createConditionForOperator,
  createDefaultConditionForColumn,
  formatConditionSummary,
  getAvailableComparisonsForColumn,
  isColumnFindable,
  isColumnGroupable,
  isColumnSortable,
  normalizeFilterToBaseFilter,
} from './gridViewQuery';

describe('gridViewQuery', () => {
  it('exposes exact available comparisons, sortability, groupability, and findability for all 13 column types', () => {
    expect(getAvailableComparisonsForColumn('text')).toEqual([
      'empty',
      'not_empty',
      'equals',
      'not_equals',
      'contains',
      'not_contains',
    ]);
    expect(getAvailableComparisonsForColumn('number')).toEqual([
      'empty',
      'not_empty',
      'equals',
      'not_equals',
      'gt',
      'lt',
      'between',
    ]);
    expect(getAvailableComparisonsForColumn('checkbox')).toEqual([
      'empty',
      'not_empty',
      'checked',
      'equals',
    ]);
    expect(getAvailableComparisonsForColumn('status')).toEqual([
      'empty',
      'not_empty',
      'equals',
      'any_of',
      'none_of',
    ]);
    expect(getAvailableComparisonsForColumn('multi_select')).toEqual([
      'empty',
      'not_empty',
      'any_of',
      'none_of',
    ]);
    expect(getAvailableComparisonsForColumn('relation')).toEqual(['empty', 'not_empty', 'references']);
    expect(getAvailableComparisonsForColumn('assignee')).toEqual(['empty', 'not_empty', 'actor_is']);
    expect(getAvailableComparisonsForColumn('image')).toEqual(['empty', 'not_empty']);
    expect(getAvailableComparisonsForColumn('recurrence')).toEqual(['empty', 'not_empty']);

    // 分组排除 4 种结构化列，允许 multi_select 与标量列；排序额外排除 multi_select；查找仅 text/url。
    expect(isColumnGroupable('multi_select')).toBe(true);
    expect(isColumnGroupable('status')).toBe(true);
    expect(isColumnGroupable('relation')).toBe(false);
    expect(isColumnGroupable('image')).toBe(false);
    expect(isColumnGroupable('assignee')).toBe(false);
    expect(isColumnGroupable('recurrence')).toBe(false);

    expect(isColumnSortable('multi_select')).toBe(false);
    expect(isColumnSortable('status')).toBe(true);
    expect(isColumnSortable('relation')).toBe(false);

    expect(isColumnFindable('text')).toBe(true);
    expect(isColumnFindable('url')).toBe(true);
    expect(isColumnFindable('number')).toBe(false);
    expect(isColumnFindable('status')).toBe(false);
  });

  it('normalizes legacy filters, counts nested group conditions, caps sorts at 3, and formats summaries', () => {
    const upgraded = normalizeFilterToBaseFilter({
      match: 'all',
      conditions: [
        { field: 'c0', op: 'contains', value: '关键' },
        { field: 'c1', op: 'gte', value: 100 },
      ],
    });
    expect(upgraded.kind).toBe('all');
    expect(countFilterConditions(upgraded)).toBe(3);

    const cols: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 160 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '日期', type: 'date', width: 120 },
      { id: 'c3', label: '网址', type: 'url', width: 140 },
      { id: 'c4', label: '标签', type: 'multi_select', width: 140 },
      {
        id: 'c5',
        label: '状态',
        type: 'status',
        width: 120,
        options: [{ id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' }],
      },
    ];
    const order = buildBaseViewOrder(
      [
        { columnId: 'c4', direction: 'asc' },
        { columnId: 'c0', direction: 'asc' },
        { columnId: 'c0', direction: 'desc' },
        { columnId: 'c1', direction: 'desc' },
        { columnId: 'c2', direction: 'asc' },
        { columnId: 'c3', direction: 'asc' },
      ],
      cols
    );
    expect(order.hasSort).toBe(true);
    expect(order.sorts).toHaveLength(MAX_VIEW_SORTS);
    expect(order.sorts.map(s => s.columnId)).toEqual(['c0', 'c1', 'c2']);

    const defaultStatusCond = createDefaultConditionForColumn(cols[5]);
    expect(defaultStatusCond).toEqual({ kind: 'equals', fieldId: 'c5', value: 'st_doing' });
    expect(formatConditionSummary(defaultStatusCond, cols[5])).toBe('状态 等于 进行中');
    expect(
      formatConditionSummary(createConditionForOperator(cols[1], 'between'), cols[1])
    ).toBe('金额 介于 0 ~ 0');
  });
});
