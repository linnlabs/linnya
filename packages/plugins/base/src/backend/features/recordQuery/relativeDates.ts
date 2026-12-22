import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { BaseFilter, BaseRelativeDateCondition } from '../../../shared/definitions/view';
import { dateStorageOf } from '../../../shared/definitions/columnTypes';
import type { BaseColumn } from '../baseDocument/layout';

type DateColumn = 'date' | 'datetime';

function boundary(date: Date, type: DateColumn, end: 'min' | 'max') {
  const year = type === 'datetime' ? date.getUTCFullYear() : date.getFullYear();
  // 存储合同使用四位年份；很大的 N 仍可查询到该方向上所有可表示的值。
  if (!(year >= 0 && year <= 9999)) {
    const day = end === 'min' ? '0000-01-01' : '9999-12-31';
    return type === 'date' ? day : day + (end === 'min' ? 'T00:00:00.000Z' : 'T23:59:59.999Z');
  }
  if (type === 'datetime') return date.toISOString();
  return `${String(year).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function compileDate(
  condition: BaseRelativeDateCondition,
  type: DateColumn,
  asOf: number
): SemanticRecordCondition {
  const { fieldId, period } = condition;
  const start = new Date(asOf);
  if (period === 'overdue') return { fieldId, kind: 'lt', value: boundary(start, type, 'min') };
  const rolling = period === 'next_days' || period === 'past_days';
  // 日期的 N 天含今天。时刻的 N 天以当前钟点为界，跨夏令时按本地日历推移。
  if (!rolling || type === 'date') start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  switch (period) {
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
      end.setDate(end.getDate() + condition.days);
      break;
    case 'past_days':
      start.setDate(start.getDate() - condition.days + (type === 'date' ? 1 : 0));
      if (type === 'date') end.setDate(end.getDate() + 1);
      break;
  }
  // 自然周期的结束边界是下一天零点，宿主的 between 包含两端。
  if (!rolling || type === 'date') end.setTime(end.getTime() - 1);
  return {
    fieldId,
    kind: 'between',
    min: boundary(start, type, 'min'),
    max: boundary(end, type, 'max'),
  };
}

export function compileRelativeDates(
  filter: BaseFilter,
  columns: ReadonlyMap<string, BaseColumn>,
  asOf: number
) {
  const resolve = (rule: BaseRelativeDateCondition) => {
    const type = dateStorageOf(columns.get(rule.fieldId)?.type);
    if (!type) throw new Error('相对日期筛选需要日期或时刻列。');
    return compileDate(rule, type, asOf);
  };
  return {
    kind: filter.kind,
    terms: [
      ...filter.terms.map(term =>
        'terms' in term
          ? { kind: term.kind, terms: [...term.terms, ...(term.relativeDates ?? []).map(resolve)] }
          : term
      ),
      ...(filter.relativeDates ?? []).map(resolve),
    ],
  };
}
