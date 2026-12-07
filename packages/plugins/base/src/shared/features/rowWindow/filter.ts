import type { ProjectFieldCondition } from '@app/schemas';
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { BaseFilter, BaseRelativeDateCondition, BaseView } from '../../definitions/view';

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
  unavailable: (id: string) => void,
  keepDate: (condition: BaseRelativeDateCondition) => boolean = () => true
): BaseFilter {
  const terms: Term[] = [];
  function accept(term: Term) {
    if ('terms' in term) {
      const children = term.terms.filter(keep);
      // 原本就空的 any 为假。仅因字段失效而空的子组则整体跳过。
      const dates = term.relativeDates?.filter(keepDate);
      if (children.length || dates?.length || (!term.terms.length && !term.relativeDates?.length))
        terms.push({ ...term, terms: children, ...(dates && { relativeDates: dates }) });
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
  const dates = filter.relativeDates?.filter(keepDate);
  const emptied =
    !terms.length && !dates?.length && (filter.terms.length || filter.relativeDates?.length);
  return { kind: emptied ? 'all' : filter.kind, terms, ...(dates && { relativeDates: dates }) };
}

/** 保存的是视图的到期规则；每次打开查询重取一次时刻，后续窗口沿用这个快照。 */
export function atQueryTime(filter: BaseView['filter'] | undefined, asOf = Date.now()) {
  if (!filter || 'conditions' in filter) return filter;
  const stamp = (term: SemanticRecordCondition) => (term.kind === 'due' ? { ...term, asOf } : term);
  return {
    ...filter,
    terms: filter.terms.map(term =>
      'terms' in term ? { ...term, terms: term.terms.map(stamp) } : stamp(term)
    ),
  };
}
export function firstDueTime(filter: BaseView['filter'] | undefined) {
  if (filter && 'terms' in filter)
    for (const term of filter.terms) {
      const due = 'terms' in term ? term.terms.find(item => item.kind === 'due') : term;
      if (due?.kind === 'due') return due.asOf;
    }
}
