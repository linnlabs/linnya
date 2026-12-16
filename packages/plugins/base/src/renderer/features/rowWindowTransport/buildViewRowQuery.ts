import type { BaseRowQuery } from '@plugin/base/shared';

/**
 * 当前视图的行查询。表格页给的 table 带着视图的查询时刻和日期分组粒度，一并带上：
 * 详情经“按给定查询读”的入口读视图时没有页面替它补，漏了会让相对日期筛选按读取当时的时刻算，与网格不一致。
 */
export function buildViewRowQuery({
  containerId,
  filter,
  sorts,
  asOf,
  groupDateUnit,
}: Pick<BaseRowQuery, 'containerId' | 'filter' | 'asOf' | 'groupDateUnit'> & {
  sorts?: BaseRowQuery['sorts'];
}): BaseRowQuery {
  return {
    containerId,
    ...(filter ? { filter } : {}),
    sorts: sorts ?? [],
    ...(asOf === undefined ? {} : { asOf }),
    ...(groupDateUnit ? { groupDateUnit } : {}),
  };
}
