import type { BaseFilter } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { ColumnChoiceFilterChange } from '../definitions/columnMenuTypes';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { changeColumnChoiceFilter, filteredColumnIds, readColumnChoiceFilter } from './columnChoiceFilter';

const TAGS: BaseGridColumn = {
  id: 'c_tag',
  label: '标签',
  type: 'multi_select',
  width: 140,
  options: [
    { id: 'a', name: '甲' },
    { id: 'b', name: '乙' },
  ],
};
const TITLE_TERM = { kind: 'contains', fieldId: 'c_title', value: '周报' } as const;
const option = (optionId: string): ColumnChoiceFilterChange => ({ kind: 'option', optionId });

describe('column choice filter', () => {
  it('连续勾选只维护这一列的一条条件，其他列的条件与位置不动，全部取消后条件消失', () => {
    const other: BaseFilter = {
      kind: 'all',
      terms: [{ kind: 'any_of', fieldId: 'c_tag', optionIds: ['a'] }, TITLE_TERM],
      relativeDates: [{ fieldId: 'c_date', period: 'today' }],
    };
    const both = changeColumnChoiceFilter(other, TAGS, option('b'));
    expect(both).toEqual({
      ...other,
      terms: [{ kind: 'any_of', fieldId: 'c_tag', optionIds: ['a', 'b'] }, TITLE_TERM],
    });
    const none = changeColumnChoiceFilter(changeColumnChoiceFilter(both, TAGS, option('a')), TAGS, option('b'));
    expect(none).toEqual({ ...other, terms: [TITLE_TERM] });
  });

  it('“为空”与标签二选一，清除去掉这一列的条件', () => {
    const tagged = changeColumnChoiceFilter(undefined, TAGS, option('a'));
    const empty = changeColumnChoiceFilter(tagged, TAGS, { kind: 'empty' });
    expect(empty.terms).toEqual([{ kind: 'empty', fieldId: 'c_tag' }]);
    expect(changeColumnChoiceFilter(empty, TAGS, option('b')).terms).toEqual([
      { kind: 'any_of', fieldId: 'c_tag', optionIds: ['b'] },
    ]);
    expect(changeColumnChoiceFilter(empty, TAGS, { kind: 'clear' }).terms).toEqual([]);
  });

  it('工具条写的“等于”读作勾了一个；已删除的标签在下次勾选时去掉', () => {
    const status: BaseGridColumn = { ...TAGS, type: 'status' };
    const equals: BaseFilter = { kind: 'all', terms: [{ kind: 'equals', fieldId: 'c_tag', value: 'a' }] };
    expect(readColumnChoiceFilter(equals, status)).toEqual({ optionIds: ['a'], empty: false });
    const stale: BaseFilter = {
      kind: 'all',
      terms: [{ kind: 'any_of', fieldId: 'c_tag', optionIds: ['gone', 'a'] }],
    };
    expect(changeColumnChoiceFilter(stale, TAGS, option('b')).terms).toEqual([
      { kind: 'any_of', fieldId: 'c_tag', optionIds: ['a', 'b'] },
    ]);
  });

  it.each<[string, BaseFilter]>([
    ['不包含', { kind: 'all', terms: [{ kind: 'none_of', fieldId: 'c_tag', optionIds: ['a'] }] }],
    ['不为空', { kind: 'all', terms: [{ kind: 'not_empty', fieldId: 'c_tag' }] }],
    [
      '同一列两条条件',
      {
        kind: 'all',
        terms: [
          { kind: 'any_of', fieldId: 'c_tag', optionIds: ['a'] },
          { kind: 'any_of', fieldId: 'c_tag', optionIds: ['b'] },
        ],
      },
    ],
    [
      '写在条件组里',
      { kind: 'all', terms: [{ kind: 'any', terms: [{ kind: 'empty', fieldId: 'c_tag' }, TITLE_TERM] }] },
    ],
    [
      '满足任一条件的多条筛选',
      { kind: 'any', terms: [TITLE_TERM, { kind: 'any_of', fieldId: 'c_tag', optionIds: ['a'] }] },
    ],
  ])('菜单表达不了的条件交给工具条，且不改写：%s', (_name, filter) => {
    expect(readColumnChoiceFilter(filter, TAGS)).toBeNull();
    expect(changeColumnChoiceFilter(filter, TAGS, option('a'))).toEqual(filter);
  });

  it('列头标记覆盖直接条件、条件组与相对日期用到的列', () => {
    expect([
      ...filteredColumnIds({
        kind: 'all',
        relativeDates: [{ fieldId: 'c_date', period: 'today' }],
        terms: [{ kind: 'any', terms: [TITLE_TERM] }, { kind: 'empty', fieldId: 'c_tag' }],
      }),
    ].sort()).toEqual(['c_date', 'c_tag', 'c_title']);
  });
});
