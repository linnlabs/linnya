import type { BaseColumnTypeDefinition, BaseColumnTypeId } from './columnTypes';

export interface BaseColumnQueryCapabilities {
  readonly comparisons: BaseColumnTypeDefinition['comparisons'];
  readonly sortable: boolean;
  readonly groupable: boolean;
}
const empty = ['empty', 'not_empty'] as const;
const text = {
  comparisons: [...empty, 'equals', 'not_equals', 'contains', 'not_contains'],
  sortable: true,
  groupable: true,
} as const;
const ordered = {
  comparisons: [...empty, 'equals', 'not_equals', 'gt', 'lt', 'between'],
  sortable: true,
  groupable: true,
} as const;
const choice = {
  comparisons: [...empty, 'equals', 'any_of', 'none_of'],
  sortable: true,
  groupable: true,
} as const;

/** 工具条与记录查询共用列能力。显示文字可排序不代表存储能用它做游标分页。 */
export const BASE_COLUMN_QUERY_CAPABILITIES: Readonly<
  Record<BaseColumnTypeId, BaseColumnQueryCapabilities>
> = {
  text,
  url: text,
  number: ordered,
  date: ordered,
  datetime: ordered,
  checkbox: { comparisons: [...empty, 'checked', 'equals'], sortable: true, groupable: true },
  select: choice,
  status: choice,
  multi_select: { comparisons: [...empty, 'any_of', 'none_of'], sortable: false, groupable: true },
  relation: { comparisons: [...empty, 'references'], sortable: false, groupable: true },
  assignee: { comparisons: [...empty, 'actor_is'], sortable: false, groupable: false },
  image: { comparisons: empty, sortable: false, groupable: false },
  // 周期的早于、晚于和排序均比较下次执行时刻，已到期使用本次查询固定的 asOf。
  recurrence: { comparisons: [...empty, 'lt', 'gt', 'due'], sortable: true, groupable: false },
};
