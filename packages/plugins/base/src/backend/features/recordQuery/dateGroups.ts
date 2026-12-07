import type {
  SemanticRecordCondition,
  SemanticRecordGroupKey,
  SemanticRecordWhere,
} from '@plugin/backend/semanticRecords';
import type { BaseRowQuery } from '../../../shared/definitions/rowWindow';

type Unit = NonNullable<BaseRowQuery['groupDateUnit']>;
type DateType = 'date' | 'datetime';
const dayMs = 86400000;
function calendarKey(d: Date) {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function bucket(day: string, unit: Unit) {
  if (unit === 'day') return day;
  if (unit === 'month') return day.slice(0, 7);
  // 已取得本地自然日。用 UTC 做日历运算，夏令时不会使一周少一天。
  const thursday = new Date(day + 'T00:00:00Z');
  thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7));
  const year = thursday.toISOString().slice(0, 4);
  const week =
    1 + Math.floor((thursday.getTime() - Date.parse(`${year}-01-01T00:00:00Z`)) / (7 * dayMs));
  return `${year}-W${String(week).padStart(2, '0')}`;
}
export function calendarGroups(
  groups: readonly { key: SemanticRecordGroupKey; count: number }[],
  type: DateType,
  unit: Unit
) {
  const counts = new Map<string | null, number>();
  for (const { key, count } of groups) {
    if (key !== null && typeof key !== 'string' && typeof key !== 'number')
      throw new Error('无法识别日期分组键。');
    const day = key === null ? null : type === 'date' ? String(key) : calendarKey(new Date(key));
    const id = day === null ? null : bucket(day, unit);
    counts.set(id, (counts.get(id) ?? 0) + count);
  }
  return Array.from(counts, ([key, count]) => ({ key, count })).sort((a, b) =>
    a.key === null ? 1 : b.key === null ? -1 : a.key.localeCompare(b.key)
  );
}
export function calendarCondition(
  fieldId: string,
  type: DateType,
  key: SemanticRecordGroupKey,
  unit: Unit
): SemanticRecordCondition {
  if (typeof key !== 'string')
    throw new Error('日期组键无效，请使用组列表中的日期、月份或 ISO 周。');
  const week = /^(\d{4})-W(\d{2})$/.exec(key);
  const start = new Date(
    (unit === 'week' ? `${week?.[1]}-01-04` : unit === 'month' ? `${key}-01` : key) + 'T00:00:00'
  );
  if (unit === 'week' && week)
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + 7 * (Number(week[2]) - 1));
  if (!Number.isFinite(start.getTime()) || bucket(calendarKey(start), unit) !== key)
    throw new Error('日期组键与当前粒度不符。');
  const end = new Date(start);
  if (unit === 'month') end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + (unit === 'week' ? 7 : 1));
  // 某些时区夏令时从午夜跳到一点；下一个自然日仍从它自己的午夜起算。
  end.setHours(0, 0, 0, 0);
  end.setTime(end.getTime() - 1);
  return {
    fieldId,
    kind: 'between',
    min: type === 'date' ? calendarKey(start) : start.toISOString(),
    max: type === 'date' ? calendarKey(end) : end.toISOString(),
  };
}
export function withinDateGroup(
  where: SemanticRecordWhere | undefined,
  condition: SemanticRecordCondition
): SemanticRecordWhere {
  if (!where) return [condition];
  if (!('terms' in where)) return [...where, condition];
  if (where.kind === 'all') return { ...where, terms: [...where.terms, condition] };
  // 记录合同允许一层子组。把日期交集分配到原有的或分支，保留空组的真值。
  return {
    kind: 'any',
    terms: where.terms.flatMap(term => {
      if (!('terms' in term)) return [{ kind: 'all' as const, terms: [term, condition] }];
      if (term.kind === 'all') return [{ kind: 'all' as const, terms: [...term.terms, condition] }];
      return term.terms.map(t => ({ kind: 'all' as const, terms: [t, condition] }));
    }),
  };
}
