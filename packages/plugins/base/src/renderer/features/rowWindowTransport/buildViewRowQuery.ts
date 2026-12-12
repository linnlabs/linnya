import type { BaseRowQuery } from '@plugin/base/shared';

export function buildViewRowQuery({
  containerId,
  filter,
  sorts,
}: Pick<BaseRowQuery, 'containerId' | 'filter'> & { sorts?: BaseRowQuery['sorts'] }): BaseRowQuery {
  return { containerId, ...(filter ? { filter } : {}), sorts: sorts ?? [] };
}
