import type { BaseView } from '../../definitions/view';
/** 开发页与记录端口只执行能完整表达的条件，避免在另一批行上编辑。 */
export function equalityTerms(filter?: BaseView['filter']) {
  if (filter?.match === 'any' && filter.conditions.length > 1)
    throw new Error('记录端口暂不支持多条件任选。');
  return (filter?.conditions ?? []).map(({ op, field, value }) => {
    if (
      op !== 'eq' ||
      (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
    )
      throw new Error('记录端口暂只支持标量等值筛选。');
    return { fieldId: field, value };
  });
}
