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
  // 文件列按第一个文件的文件名排序、按文件名找子串；记录端口不支持“不包含”，也不按文件分组。
  file: { comparisons: [...empty, 'contains'], sortable: true, groupable: false },
  // 周期的早于、晚于和排序均比较下次执行时刻，已到期使用本次查询固定的 asOf。
  recurrence: { comparisons: [...empty, 'lt', 'gt', 'due'], sortable: true, groupable: false },
  // 货币、百分比、评分只换数字的显示，查询规则同数字；电话、邮箱同文字。
  currency: ordered,
  percent: ordered,
  rating: ordered,
  phone: text,
  email: text,
  // 一格是一套配色：筛选只认“包含某个色值”和空值。不排序：按色值文字排出的次序（#0… 在 #F… 前）
  // 和颜色深浅、色相都对不上，给人看像是排了其实没意义。已保存的颜色排序在读视图时标成失效条件。
  color: { comparisons: [...empty, 'contains', 'not_contains'], sortable: false, groupable: false },
  // 每行一个号码或时刻，按它们分组没有意义。
  autonumber: { comparisons: ordered.comparisons, sortable: true, groupable: false },
  created_time: { comparisons: ordered.comparisons, sortable: true, groupable: false },
  modified_time: { comparisons: ordered.comparisons, sortable: true, groupable: false },
  // 与人员列同一套能力。
  modified_by: { comparisons: [...empty, 'actor_is'], sortable: false, groupable: false },
};
