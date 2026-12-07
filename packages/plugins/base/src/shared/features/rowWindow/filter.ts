import type { ProjectFieldCondition } from '@app/schemas';
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { BaseFilter, BaseView } from '../../definitions/view';

type Term = BaseFilter['terms'][number];
function upgrade({ field: fieldId, op, value }: ProjectFieldCondition): Term | undefined {
  if (op === 'empty' || op === 'not_empty') return { kind: op, fieldId };
  if (op === 'eq' && typeof value === 'boolean') return { kind: 'equals', fieldId, value };
  if (typeof value !== 'string' && typeof value !== 'number') return;
  switch (op) {
    case 'eq':
      return { kind: 'equals', fieldId, value };
    case 'neq':
      return { kind: 'not_equals', fieldId, value };
    case 'contains':
    case 'not_contains':
      return typeof value === 'string' ? { kind: op, fieldId, value } : undefined;
    case 'gt':
    case 'lt':
      return { kind: op, fieldId, value };
    case 'gte':
    case 'lte':
      return {
        kind: 'any',
        terms: [
          { kind: op === 'gte' ? 'gt' : 'lt', fieldId, value },
          { kind: 'equals', fieldId, value },
        ],
      };
  }
}
export function resolveFilter(
  filter: BaseView['filter'],
  keep: (condition: SemanticRecordCondition) => boolean,
  unavailable: (id: string) => void
): BaseFilter {
  const terms: Term[] = [];
  function accept(term: Term) {
    if ('terms' in term) {
      const children = term.terms.filter(keep);
      // 原本就空的 any 为假。仅因字段失效而空的子组则整体跳过。
      if (children.length || !term.terms.length) terms.push({ ...term, terms: children });
    } else if (keep(term)) terms.push(term);
  }
  if ('conditions' in filter) {
    for (const c of filter.conditions) {
      const next = upgrade(c);
      if (!next) unavailable(c.field);
      // 旧版闭边界比较展开成两个条件，只有两半都可执行才能保留其含义。
      else if ('terms' in next) {
        if (next.terms.every(keep)) terms.push(next);
      } else if (keep(next)) terms.push(next);
    }
    return { kind: terms.length ? filter.match : 'all', terms };
  }
  filter.terms.forEach(accept);
  return { kind: !terms.length && filter.terms.length ? 'all' : filter.kind, terms };
}
