import type { WorkspaceMessageKey } from '@/domains/workspace/definitions/workspaceMessages';
import type { ProjectOverviewFilters, ProjectOverviewModifiedRange } from '../definitions/projectOverview';
import type { ProjectOverviewFilterField } from '../definitions/projectOverviewToolbar';

/** 选择框里“全部”那一项的值：类型、位置、标签三行共用。 */
export const PROJECT_OVERVIEW_FILTER_ALL = '__all__';
/** 标签选择框底部的“管理标签…”：选中时打开标签管理，不改筛选。 */
export const PROJECT_OVERVIEW_MANAGE_TAGS = '__manage_tags__';
/** 保存的筛选可能同时要求几个标签（Agent 用 CLI 建的），选择框里没有对应的一项；补一项只读的“几个标签”显示当前值。 */
export const PROJECT_OVERVIEW_MULTIPLE_TAGS = '__multiple_tags__';

export const PROJECT_OVERVIEW_MODIFIED_RANGES: readonly {
  readonly value: ProjectOverviewModifiedRange;
  readonly key: WorkspaceMessageKey;
}[] = [
  { value: 'any', key: 'workspace.projectOverview.filter.modifiedAll' },
  { value: 'today', key: 'workspace.projectOverview.filter.today' },
  { value: 'week', key: 'workspace.projectOverview.filter.week' },
  { value: 'month', key: 'workspace.projectOverview.filter.month' },
];

/**
 * 内建字段（name、type、created、updated）不是语义层字段：条件文字用这里的名字，
 * 标签或字段删除后也不因“查不到这个字段”而去掉。
 */
export const PROJECT_OVERVIEW_BUILTIN_CONDITION_FIELDS: ReadonlyMap<string, WorkspaceMessageKey> = new Map<string, WorkspaceMessageKey>([
  ['name', 'workspace.projectOverview.condition.builtin.name'],
  ['type', 'workspace.projectOverview.condition.builtin.type'],
  ['created', 'workspace.projectOverview.condition.builtin.created'],
  ['updated', 'workspace.projectOverview.condition.builtin.updated'],
]);

/** 位置选择框的值：路径各段用 NUL 连接，文件夹名里不会出现它；空字符串是根目录本身。 */
export function projectOverviewLocationKey(path: readonly string[]): string {
  return path.join('\u0000');
}

/** 有没有任何条件或搜索词：有时工具条显示结果数。 */
export function isProjectOverviewFiltering(filters: ProjectOverviewFilters): boolean {
  return filters.nodeType !== null
    || filters.modified !== 'any'
    || filters.location !== null
    || filters.tags.length > 0
    || filters.where.length > 0
    || filters.query.trim().length > 0;
}

/** “筛选”弹层里某一行选择框当前显示的值。 */
export function projectOverviewFilterFieldValue(filters: ProjectOverviewFilters, field: ProjectOverviewFilterField): string {
  switch (field) {
    case 'nodeType': return filters.nodeType ?? PROJECT_OVERVIEW_FILTER_ALL;
    case 'modified': return filters.modified;
    case 'location': return filters.location === null ? PROJECT_OVERVIEW_FILTER_ALL : projectOverviewLocationKey(filters.location);
    case 'tags': return filters.tags.length > 1 ? PROJECT_OVERVIEW_MULTIPLE_TAGS : filters.tags[0] ?? PROJECT_OVERVIEW_FILTER_ALL;
  }
}

/**
 * 在“筛选”弹层里选了一项之后的结果：新的筛选条件；选中“管理标签…”时是 `manage-tags`，由页面打开标签管理；
 * 选中只读的“几个标签”时不变（null）。位置按当前文档里出现过的路径还原，路径已不存在时回到全部位置。
 */
export function applyProjectOverviewFilterValue(
  filters: ProjectOverviewFilters,
  field: ProjectOverviewFilterField,
  value: string,
  locations: readonly (readonly string[])[],
): ProjectOverviewFilters | 'manage-tags' | null {
  switch (field) {
    case 'nodeType':
      return { ...filters, nodeType: value === PROJECT_OVERVIEW_FILTER_ALL ? null : value };
    case 'modified':
      return { ...filters, modified: PROJECT_OVERVIEW_MODIFIED_RANGES.find(item => item.value === value)?.value ?? 'any' };
    case 'location': {
      const location = value === PROJECT_OVERVIEW_FILTER_ALL
        ? null
        : value === '' ? [] : locations.find(path => projectOverviewLocationKey(path) === value) ?? null;
      return { ...filters, location };
    }
    case 'tags':
      if (value === PROJECT_OVERVIEW_MANAGE_TAGS) return 'manage-tags';
      if (value === PROJECT_OVERVIEW_MULTIPLE_TAGS) return null;
      return { ...filters, tags: value === PROJECT_OVERVIEW_FILTER_ALL ? [] : [value] };
  }
}

/**
 * 标签或字段本身改了之后，界面上临时的条件里去掉引用了已删除标签或字段的部分；内建字段的条件保留。
 * 没有可去掉的就返回 null，调用方不必写回（避免无谓地触发一次重新筛选）。
 */
export function pruneProjectOverviewFiltersForSchema(
  filters: ProjectOverviewFilters,
  /** 改动后仍存在的标签与字段（标签管理返回的 SemanticSchemaOverview 即可）。 */
  overview: { readonly tags: readonly { readonly id: string }[]; readonly properties: readonly { readonly id: string }[] },
): ProjectOverviewFilters | null {
  const tagIds = new Set(overview.tags.map(tag => tag.id));
  const fieldIds = new Set(overview.properties.map(property => property.id));
  const tags = filters.tags.filter(id => tagIds.has(id));
  const where = filters.where.filter(condition => (
    fieldIds.has(condition.field) || PROJECT_OVERVIEW_BUILTIN_CONDITION_FIELDS.has(condition.field)
  ));
  if (tags.length === filters.tags.length && where.length === filters.where.length) return null;
  return { ...filters, tags, where };
}
