import type { JsonValue } from '@app/schemas';
import type {
  SemanticRecordCondition,
  SemanticRecordGroupKey,
} from '@app/schemas/semantic-field-values';
import type { BaseFilter, BaseRowQuery, BaseSort } from '@plugin/base/shared';
import { isConditionGroup, normalizeFilterToBaseFilter } from '../features/grid';

function isCellEmpty(val: JsonValue | undefined): boolean {
  if (val === undefined || val === null || val === '') return true;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function matchesCondition(
  cells: Readonly<Record<string, JsonValue>>,
  cond: SemanticRecordCondition
): boolean {
  const val = cells[cond.fieldId];
  switch (cond.kind) {
    case 'empty':
      return isCellEmpty(val);
    case 'not_empty':
      return !isCellEmpty(val);
    case 'due':
      return (
        typeof val === 'object' &&
        val !== null &&
        !Array.isArray(val) &&
        val.kind === 'schedule' &&
        typeof val.nextAt === 'number' &&
        val.nextAt <= cond.asOf
      );
    case 'checked':
      return (val === true) === cond.value;
    case 'equals':
      if (typeof val === 'string' && typeof cond.value === 'string') {
        return val.normalize('NFKC').toLowerCase() === cond.value.normalize('NFKC').toLowerCase();
      }
      return val === cond.value;
    case 'not_equals':
      if (val === null || val === undefined) return false;
      if (typeof val === 'string' && typeof cond.value === 'string') {
        return val.normalize('NFKC').toLowerCase() !== cond.value.normalize('NFKC').toLowerCase();
      }
      return val !== cond.value;
    case 'contains':
      return (
        typeof val === 'string' &&
        val.normalize('NFKC').toLowerCase().includes(cond.value.normalize('NFKC').toLowerCase())
      );
    case 'not_contains':
      return (
        typeof val === 'string' &&
        !val.normalize('NFKC').toLowerCase().includes(cond.value.normalize('NFKC').toLowerCase())
      );
    case 'gt':
      return (
        (typeof val === 'number' && typeof cond.value === 'number' && val > cond.value) ||
        (typeof val === 'string' && typeof cond.value === 'string' && val > cond.value)
      );
    case 'lt':
      return (
        (typeof val === 'number' && typeof cond.value === 'number' && val < cond.value) ||
        (typeof val === 'string' && typeof cond.value === 'string' && val < cond.value)
      );
    case 'between':
      return (
        (typeof val === 'number' &&
          typeof cond.min === 'number' &&
          typeof cond.max === 'number' &&
          val >= cond.min &&
          val <= cond.max) ||
        (typeof val === 'string' &&
          typeof cond.min === 'string' &&
          typeof cond.max === 'string' &&
          val >= cond.min &&
          val <= cond.max)
      );
    case 'any_of':
      if (Array.isArray(val)) {
        return val.some(item => typeof item === 'string' && cond.optionIds.includes(item));
      }
      return typeof val === 'string' && cond.optionIds.includes(val);
    case 'none_of':
      if (Array.isArray(val)) {
        return !val.some(item => typeof item === 'string' && cond.optionIds.includes(item));
      }
      return typeof val !== 'string' || !cond.optionIds.includes(val);
    case 'references':
      return (
        typeof val === 'object' &&
        val !== null &&
        !Array.isArray(val) &&
        val.kind === 'relation' &&
        Array.isArray(val.targets) &&
        val.targets.some(
          t =>
            typeof t === 'object' &&
            t !== null &&
            !Array.isArray(t) &&
            t.kind === cond.target.kind &&
            t.id === cond.target.id
        )
      );
    case 'actor_is':
      if (
        typeof val !== 'object' ||
        val === null ||
        Array.isArray(val) ||
        val.kind !== 'actor' ||
        typeof val.actor !== 'object' ||
        val.actor === null ||
        Array.isArray(val.actor)
      ) {
        return false;
      }
      if (cond.actor.kind === 'external') return val.actor.kind === 'external';
      return val.actor.kind === cond.actor.kind && val.actor.id === cond.actor.id;
  }
}

export function matchesAllTypesFilter(
  cells: Readonly<Record<string, JsonValue>>,
  filter: BaseRowQuery['filter']
): boolean {
  const normalized: BaseFilter = normalizeFilterToBaseFilter(filter);
  if (normalized.terms.length === 0) return true;
  const evalTerm = (term: BaseFilter['terms'][number]): boolean => {
    if (isConditionGroup(term)) {
      if (term.terms.length === 0) return term.kind === 'all';
      return term.kind === 'all'
        ? term.terms.every(c => matchesCondition(cells, c))
        : term.terms.some(c => matchesCondition(cells, c));
    }
    return matchesCondition(cells, term);
  };
  return normalized.kind === 'all'
    ? normalized.terms.every(evalTerm)
    : normalized.terms.some(evalTerm);
}

export function extractGroupKeysForCell(
  val: JsonValue | undefined
): readonly SemanticRecordGroupKey[] {
  if (val === undefined || val === null || val === '') return [null];
  if (Array.isArray(val)) {
    const strIds = val.filter(
      (item): item is string => typeof item === 'string' && item.length > 0
    );
    return strIds.length > 0 ? strIds : [null];
  }
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return [val];
  }
  return [null];
}

export function compareCellValuesForSort(
  a: JsonValue | undefined,
  b: JsonValue | undefined,
  direction: BaseSort['direction']
): number {
  const aEmpty = isCellEmpty(a);
  const bEmpty = isCellEmpty(b);
  if (aEmpty && bEmpty) return 0;
  // 与后端合同一致：空值在升序和降序中均排最后。
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  const sign = direction === 'asc' ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return sign * (a - b);
  if (typeof a === 'boolean' && typeof b === 'boolean') return sign * (Number(a) - Number(b));
  return sign * String(a).localeCompare(String(b));
}
