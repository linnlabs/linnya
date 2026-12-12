import type { JsonValue } from '@app/schemas';
import type {
  SemanticRecordCondition,
  SemanticRecordGroupKey,
} from '@app/schemas/semantic-field-values';
import type {
  BaseFilter,
  BaseRelativeDateCondition,
  BaseRowQuery,
  BaseSort,
} from '@plugin/base/shared';
import {
  isConditionGroup,
  normalizeFilterToBaseFilter,
  serializeGroupKey,
} from '../features/grid';

function readScheduleNextAt(val: JsonValue | undefined): number | null {
  if (
    typeof val === 'object' &&
    val !== null &&
    !Array.isArray(val) &&
    val.kind === 'schedule' &&
    typeof val.nextAt === 'number' &&
    Number.isFinite(val.nextAt)
  ) {
    return val.nextAt;
  }
  return null;
}

function isCellEmpty(val: JsonValue | undefined): boolean {
  if (val === undefined || val === null || val === '') return true;
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object') {
    if (val.kind === 'relation') {
      return !Array.isArray(val.targets) || val.targets.length === 0;
    }
    if (val.kind === 'schedule') {
      return val.schedule === null || val.schedule === undefined;
    }
  }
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
    case 'due': {
      const nextAt = readScheduleNextAt(val);
      return nextAt !== null && nextAt <= cond.asOf;
    }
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
    case 'gt': {
      const nextAt = readScheduleNextAt(val);
      if (nextAt !== null && typeof cond.value === 'number') return nextAt > cond.value;
      return (
        (typeof val === 'number' && typeof cond.value === 'number' && val > cond.value) ||
        (typeof val === 'string' && typeof cond.value === 'string' && val > cond.value)
      );
    }
    case 'lt': {
      const nextAt = readScheduleNextAt(val);
      if (nextAt !== null && typeof cond.value === 'number') return nextAt < cond.value;
      return (
        (typeof val === 'number' && typeof cond.value === 'number' && val < cond.value) ||
        (typeof val === 'string' && typeof cond.value === 'string' && val < cond.value)
      );
    }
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

function formatDateBoundary(date: Date, isDateTime: boolean): string {
  if (isDateTime) return date.toISOString();
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function matchesRelativeDateCondition(
  cells: Readonly<Record<string, JsonValue>>,
  cond: BaseRelativeDateCondition,
  asOf = Date.now()
): boolean {
  const val = cells[cond.fieldId];
  if (typeof val !== 'string' || val.length === 0) return false;
  const isDateTime = val.includes('T');
  const start = new Date(asOf);
  if (cond.period === 'overdue') {
    if (isDateTime) {
      const valMs = Date.parse(val);
      return Number.isFinite(valMs) && valMs < asOf;
    }
    return val < formatDateBoundary(start, false);
  }
  const rolling = cond.period === 'next_days' || cond.period === 'past_days';
  if (!rolling || !isDateTime) start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  switch (cond.period) {
    case 'today':
      end.setDate(start.getDate() + 1);
      break;
    case 'this_week':
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
      end.setTime(start.getTime());
      end.setDate(end.getDate() + 7);
      break;
    case 'this_month':
      start.setDate(1);
      end.setMonth(end.getMonth() + 1, 1);
      break;
    case 'next_days':
      end.setDate(end.getDate() + cond.days);
      break;
    case 'past_days':
      start.setDate(start.getDate() - cond.days + (isDateTime ? 0 : 1));
      if (!isDateTime) end.setDate(end.getDate() + 1);
      break;
  }
  if (!rolling || !isDateTime) end.setTime(end.getTime() - 1);
  if (isDateTime) {
    const valMs = Date.parse(val);
    return Number.isFinite(valMs) && valMs >= start.getTime() && valMs <= end.getTime();
  }
  const minDay = formatDateBoundary(start, false);
  const maxDay = formatDateBoundary(end, false);
  return val >= minDay && val <= maxDay;
}

export function matchesAllTypesFilter(
  cells: Readonly<Record<string, JsonValue>>,
  filter: BaseRowQuery['filter'],
  asOf = Date.now()
): boolean {
  const normalized: BaseFilter = normalizeFilterToBaseFilter(filter);
  const rootRelativeDates = normalized.relativeDates ?? [];
  if (normalized.terms.length === 0 && rootRelativeDates.length === 0) return true;
  const evalTerm = (term: BaseFilter['terms'][number]): boolean => {
    if (isConditionGroup(term)) {
      const childRel = term.relativeDates ?? [];
      if (term.terms.length === 0 && childRel.length === 0) return term.kind === 'all';
      const checks = [
        ...term.terms.map(c => matchesCondition(cells, c)),
        ...childRel.map(r => matchesRelativeDateCondition(cells, r, asOf)),
      ];
      return term.kind === 'all' ? checks.every(Boolean) : checks.some(Boolean);
    }
    return matchesCondition(cells, term);
  };
  const rootChecks = [
    ...normalized.terms.map(evalTerm),
    ...rootRelativeDates.map(r => matchesRelativeDateCondition(cells, r, asOf)),
  ];
  return normalized.kind === 'all' ? rootChecks.every(Boolean) : rootChecks.some(Boolean);
}

export function groupKeysEqual(a: SemanticRecordGroupKey, b: SemanticRecordGroupKey): boolean {
  return serializeGroupKey(a) === serializeGroupKey(b);
}

export function extractGroupKeysForCell(
  val: JsonValue | undefined,
  unavailableTargetKeys?: ReadonlySet<string>
): readonly SemanticRecordGroupKey[] {
  if (val === undefined || val === null || val === '') return [null];
  if (Array.isArray(val)) {
    const strIds = val.filter(
      (item): item is string => typeof item === 'string' && item.length > 0
    );
    return strIds.length > 0 ? strIds : [null];
  }
  if (typeof val === 'object' && val.kind === 'relation') {
    if (!Array.isArray(val.targets) || val.targets.length === 0) return [null];
    const seen = new Set<string>();
    const out: SemanticRecordGroupKey[] = [];
    for (const rawTarget of val.targets) {
      if (
        typeof rawTarget !== 'object' ||
        rawTarget === null ||
        Array.isArray(rawTarget) ||
        (rawTarget.kind !== 'record' && rawTarget.kind !== 'document') ||
        typeof rawTarget.id !== 'string' ||
        rawTarget.id.length === 0
      ) {
        continue;
      }
      const token = `${rawTarget.kind}:${rawTarget.id}`;
      const key: SemanticRecordGroupKey = unavailableTargetKeys?.has(token)
        ? { kind: 'unavailable' }
        : { kind: rawTarget.kind, id: rawTarget.id };
      const keyId = serializeGroupKey(key);
      if (!seen.has(keyId)) {
        seen.add(keyId);
        out.push(key);
      }
    }
    return out.length > 0 ? out : [null];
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
  const aSchedule = readScheduleNextAt(a);
  const bSchedule = readScheduleNextAt(b);
  if (
    (typeof a === 'object' && a !== null && !Array.isArray(a) && a.kind === 'schedule') ||
    (typeof b === 'object' && b !== null && !Array.isArray(b) && b.kind === 'schedule')
  ) {
    if (aSchedule === null && bSchedule === null) return 0;
    if (aSchedule === null) return 1;
    if (bSchedule === null) return -1;
    return (direction === 'asc' ? 1 : -1) * (aSchedule - bSchedule);
  }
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
