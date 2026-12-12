import {
  DEFAULT_PROJECT_OVERVIEW_SORT,
  EMPTY_PROJECT_OVERVIEW_FILTERS,
  type ProjectOverviewColumnId,
  type ProjectOverviewFilters,
  type ProjectOverviewSort,
  type ProjectOverviewSortKey,
} from '../definitions/projectOverview';
import {
  PROJECT_OVERVIEW_FILTER_FIELDS,
  type ProjectOverviewFilterField,
  type ProjectSortMenuChoice,
  type ProjectTableHeaderMenuAction,
} from '../definitions/projectOverviewToolbar';

/*
 * 文件页工具条与列头菜单的规则。条件不再常驻工具条，全部收进“筛选”弹层：
 * 四个固定字段各一行，字段条件另成一组只能清除；工具条按钮只显示“有几个条件”。
 */

export function isProjectOverviewFilterFieldSet(filters: ProjectOverviewFilters, field: ProjectOverviewFilterField): boolean {
  switch (field) {
    case 'nodeType': return filters.nodeType !== null;
    case 'modified': return filters.modified !== 'any';
    case 'location': return filters.location !== null;
    case 'tags': return filters.tags.length > 0;
  }
}

/**
 * “筛选 N”的 N：设了条件的固定字段各算一个（标签那一行即使要求几个标签也算一个，和弹层一行对应），
 * 每条字段条件各算一个。搜索是一次性的，不算条件。
 */
export function countProjectOverviewFilterConditions(filters: ProjectOverviewFilters): number {
  return PROJECT_OVERVIEW_FILTER_FIELDS.filter(field => isProjectOverviewFilterFieldSet(filters, field)).length
    + filters.where.length;
}

export function clearProjectOverviewFilterField(
  filters: ProjectOverviewFilters,
  field: ProjectOverviewFilterField,
): ProjectOverviewFilters {
  switch (field) {
    case 'nodeType': return { ...filters, nodeType: null };
    case 'modified': return { ...filters, modified: 'any' };
    case 'location': return { ...filters, location: null };
    case 'tags': return { ...filters, tags: [] };
  }
}

/** 字段条件界面上只能清除，不能编辑：编辑要另造一套条件编辑器，等真有需要再说。 */
export function removeProjectOverviewFieldCondition(filters: ProjectOverviewFilters, index: number): ProjectOverviewFilters {
  return { ...filters, where: filters.where.filter((_, position) => position !== index) };
}

/** “清除全部条件”：搜索词保留（它不是条件，也不进保存的筛选）。 */
export function clearProjectOverviewFilterConditions(filters: ProjectOverviewFilters): ProjectOverviewFilters {
  return { ...EMPTY_PROJECT_OVERVIEW_FILTERS, query: filters.query };
}

/**
 * 默认排序（最近修改，最新在前）不算改过：“排序”按钮不点亮，列头上的排序图标已经说明了按什么排。
 * 点亮会让人以为这里被改过。
 */
export function isDefaultProjectOverviewSort(sort: ProjectOverviewSort): boolean {
  return sort.key === DEFAULT_PROJECT_OVERVIEW_SORT.key && sort.direction === DEFAULT_PROJECT_OVERVIEW_SORT.direction;
}

function isSortDirectionChoice(choice: string): choice is 'asc' | 'desc' {
  return choice === 'asc' || choice === 'desc';
}

/** 工具条“排序”菜单：选一列时按这一列的默认方向排（已经按它排时保持方向），选方向时只改方向。 */
export function applyProjectSortMenuChoice<Key extends string>(
  sort: { readonly key: Key; readonly direction: 'asc' | 'desc' },
  choice: ProjectSortMenuChoice<Key>,
  defaultDirection: (key: Key) => 'asc' | 'desc',
): { readonly key: Key; readonly direction: 'asc' | 'desc' } {
  if (isSortDirectionChoice(choice)) return { key: sort.key, direction: choice };
  if (choice === sort.key) return sort;
  return { key: choice, direction: defaultDirection(choice) };
}

/** 名称列固定在最前，不能隐藏；其余列可以从列头菜单隐藏。 */
export function isHideableProjectOverviewColumn(key: ProjectOverviewSortKey): key is ProjectOverviewColumnId {
  return key !== 'name';
}

export function projectOverviewHeaderMenuActions(key: ProjectOverviewSortKey): readonly ProjectTableHeaderMenuAction[] {
  return isHideableProjectOverviewColumn(key) ? ['asc', 'desc', 'hide'] : ['asc', 'desc'];
}

export type ProjectOverviewHeaderCommand =
  | { readonly kind: 'sort'; readonly sort: ProjectOverviewSort }
  | { readonly kind: 'hide'; readonly column: ProjectOverviewColumnId };

/** 列头菜单选中一项后要做的事；名称列的“隐藏”不存在，返回 null。 */
export function projectOverviewHeaderCommand(
  key: ProjectOverviewSortKey,
  action: ProjectTableHeaderMenuAction,
): ProjectOverviewHeaderCommand | null {
  if (action === 'hide') return isHideableProjectOverviewColumn(key) ? { kind: 'hide', column: key } : null;
  return { kind: 'sort', sort: { key, direction: action } };
}
