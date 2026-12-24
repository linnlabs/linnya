import { describe, expect, it } from 'vitest';
import type { ProjectFieldCondition } from '@app/schemas';
import {
  DEFAULT_PROJECT_OVERVIEW_SORT,
  EMPTY_PROJECT_OVERVIEW_FILTERS,
  type ProjectOverviewFilters,
} from '../../definitions/projectOverview';
import { DEFAULT_PROJECT_OVERVIEW_LAYOUT, hideProjectOverviewColumn } from '../projectOverviewLayout';
import { defaultProjectOverviewSortDirection } from '../projectOverviewPresentation';
import {
  applyProjectSortMenuChoice,
  clearProjectOverviewFilterConditions,
  countProjectOverviewFilterConditions,
  isDefaultProjectOverviewSort,
  isProjectOverviewFilterFieldSet,
  projectOverviewHeaderCommand,
  projectOverviewHeaderMenuActions,
  removeProjectOverviewFieldCondition,
} from '../projectOverviewToolbar';
import { applyProjectOverviewFilterValue, PROJECT_OVERVIEW_FILTER_ALL } from '../projectOverviewFilterFields';

const stageWriting: ProjectFieldCondition = { field: 'stage', op: 'eq', value: 'writing' };
const yearAfter: ProjectFieldCondition = { field: 'year', op: 'gte', value: 2017 };

describe('文件页“筛选”弹层', () => {
  it('按行设条件，选回“全部”就清除这一行，个数跟着变；搜索不算条件', () => {
    let filters: ProjectOverviewFilters = { ...EMPTY_PROJECT_OVERVIEW_FILTERS, query: '夜班' };
    expect(countProjectOverviewFilterConditions(filters)).toBe(0);

    filters = { ...filters, modified: 'week', tags: ['interview', 'draft'] };
    // 标签那一行要求几个标签也只算一个条件，与弹层里的一行对应。
    expect(countProjectOverviewFilterConditions(filters)).toBe(2);
    expect(isProjectOverviewFilterFieldSet(filters, 'tags')).toBe(true);
    expect(isProjectOverviewFilterFieldSet(filters, 'nodeType')).toBe(false);

    const cleared = applyProjectOverviewFilterValue(filters, 'tags', PROJECT_OVERVIEW_FILTER_ALL, []);
    if (cleared === null || cleared === 'manage-tags') throw new Error('选回“全部”应当得到新的筛选条件');
    expect(cleared.tags).toEqual([]);
    expect(cleared.modified).toBe('week');
    expect(countProjectOverviewFilterConditions(cleared)).toBe(1);
  });

  it('Agent 建的字段条件只能逐条清除，不影响其他条件', () => {
    const filters: ProjectOverviewFilters = { ...EMPTY_PROJECT_OVERVIEW_FILTERS, location: [], where: [stageWriting, yearAfter] };
    expect(countProjectOverviewFilterConditions(filters)).toBe(3);

    const next = removeProjectOverviewFieldCondition(filters, 0);
    expect(next.where).toEqual([yearAfter]);
    expect(next.location).toEqual([]);
    expect(countProjectOverviewFilterConditions(next)).toBe(2);
  });

  it('清除全部条件：固定字段与字段条件都回到空，只保留搜索词', () => {
    const filters: ProjectOverviewFilters = {
      nodeType: 'markdown', modified: 'today', location: ['资料'], tags: ['t'], where: [stageWriting], query: '采访',
    };
    expect(clearProjectOverviewFilterConditions(filters)).toEqual({ ...EMPTY_PROJECT_OVERVIEW_FILTERS, query: '采访' });
  });
});

describe('排序按钮', () => {
  it('默认排序（最近修改，最新在前）不点亮；改成别的再改回来又不点亮', () => {
    expect(isDefaultProjectOverviewSort(DEFAULT_PROJECT_OVERVIEW_SORT)).toBe(true);
    const ascending = applyProjectSortMenuChoice(DEFAULT_PROJECT_OVERVIEW_SORT, 'asc', defaultProjectOverviewSortDirection);
    expect(ascending).toEqual({ key: 'modified', direction: 'asc' });
    expect(isDefaultProjectOverviewSort(ascending)).toBe(false);
    const back = applyProjectSortMenuChoice(ascending, 'desc', defaultProjectOverviewSortDirection);
    expect(isDefaultProjectOverviewSort(back)).toBe(true);
  });

  it('菜单选另一列时按那一列的默认方向，选同一列保持方向', () => {
    const byName = applyProjectSortMenuChoice(DEFAULT_PROJECT_OVERVIEW_SORT, 'name', defaultProjectOverviewSortDirection);
    expect(byName).toEqual({ key: 'name', direction: 'asc' });
    const descending = { key: 'name' as const, direction: 'desc' as const };
    expect(applyProjectSortMenuChoice(descending, 'name', defaultProjectOverviewSortDirection)).toBe(descending);
  });
});

describe('列头菜单', () => {
  it('名称列只有升序、降序，不能隐藏；其他列可以隐藏', () => {
    expect(projectOverviewHeaderMenuActions('name')).toEqual(['asc', 'desc']);
    expect(projectOverviewHeaderMenuActions('source')).toEqual(['asc', 'desc', 'hide']);
    expect(projectOverviewHeaderCommand('name', 'hide')).toBeNull();
  });

  it('升序、降序改排序；隐藏此列只把这一列藏起来，其余列不动', () => {
    expect(projectOverviewHeaderCommand('tags', 'asc')).toEqual({ kind: 'sort', sort: { key: 'tags', direction: 'asc' } });
    expect(projectOverviewHeaderCommand('name', 'desc')).toEqual({ kind: 'sort', sort: { key: 'name', direction: 'desc' } });

    const command = projectOverviewHeaderCommand('source', 'hide');
    expect(command).toEqual({ kind: 'hide', column: 'source' });
    if (command?.kind !== 'hide') throw new Error('应得到隐藏命令');
    const layout = hideProjectOverviewColumn(DEFAULT_PROJECT_OVERVIEW_LAYOUT, command.column);
    expect(layout.columns.find(column => column.id === 'source')?.visible).toBe(false);
    expect(layout.columns.filter(column => column.id !== 'source'))
      .toEqual(DEFAULT_PROJECT_OVERVIEW_LAYOUT.columns.filter(column => column.id !== 'source'));
    // 已经隐藏的列再隐藏一次仍是隐藏（不是切换）。
    expect(hideProjectOverviewColumn(layout, 'source').columns.find(column => column.id === 'source')?.visible).toBe(false);
  });
});
