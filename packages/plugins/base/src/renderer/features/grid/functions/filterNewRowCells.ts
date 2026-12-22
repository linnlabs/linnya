import type { JsonValue } from '@app/schemas';
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import { isRecord } from '@linnya/foundation';
import {
  BASE_COLUMN_QUERY_CAPABILITIES,
  type BaseFilter,
  type BaseRelativeDateCondition,
  type BaseView,
} from '@plugin/base/shared';
import { buildActorJsonValue, buildRelationJsonValue, formatCalendarDateFromDate } from './cellValueParsing';
import { normalizeFilterToBaseFilter } from './gridViewQuery';
import type { BaseGridColumn } from '../definitions/gridTypes';

export interface FilterNewRowCellsInput {
  readonly filter: BaseView['filter'] | undefined;
  /** 本表全部列（含隐藏列）；筛选可能引用当前视图没有显示的列。 */
  readonly columns: readonly BaseGridColumn[];
  /** 本次填写使用的本地日期，供相对日期 today 使用。 */
  readonly today: Date;
}

type ConditionGroup = Pick<BaseFilter, 'kind' | 'terms' | 'relativeDates'>;

function optionExists(column: BaseGridColumn, optionId: string): boolean {
  return column.options === undefined || column.options.some(option => option.id === optionId);
}

function canCarryFilterValue(column: BaseGridColumn): boolean {
  return (
    !column.readonly &&
    column.type !== 'autonumber' &&
    !column.generation &&
    !column.unique
  );
}

function equalsValue(column: BaseGridColumn, value: string | number | boolean): JsonValue | undefined {
  if (!BASE_COLUMN_QUERY_CAPABILITIES[column.type].comparisons.includes('equals')) return undefined;
  switch (column.type) {
    case 'checkbox':
      return typeof value === 'boolean' ? value : undefined;
    case 'select':
    case 'status':
      return typeof value === 'string' && optionExists(column, value) ? value : undefined;
    case 'date':
    case 'datetime':
      return typeof value === 'string' ? value : undefined;
    case 'number':
    case 'currency':
    case 'percent':
    case 'rating':
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    case 'text':
    case 'url':
    case 'phone':
    case 'email':
      return typeof value === 'string' ? value : undefined;
    default:
      return undefined;
  }
}

function singleOptionValue(column: BaseGridColumn, optionIds: readonly string[]): JsonValue | undefined {
  if (optionIds.length !== 1) return undefined;
  const optionId = optionIds[0];
  if (typeof optionId !== 'string' || !optionExists(column, optionId)) return undefined;
  if (column.type === 'select' || column.type === 'status') return optionId;
  if (column.type === 'multi_select') return [optionId];
  return undefined;
}

function conditionCellValue(
  condition: SemanticRecordCondition,
  column: BaseGridColumn
): JsonValue | undefined {
  switch (condition.kind) {
    case 'equals':
      return equalsValue(column, condition.value);
    case 'checked':
      return column.type === 'checkbox' && condition.value === true ? true : undefined;
    case 'any_of':
      return singleOptionValue(column, condition.optionIds);
    case 'references':
      return column.type === 'relation' && condition.target.id
        ? buildRelationJsonValue([condition.target])
        : undefined;
    case 'actor_is':
      return column.type === 'assignee' ? buildActorJsonValue(condition.actor) : undefined;
    default:
      return undefined;
  }
}

function sameJsonValue(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameJsonValue(item, b[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameJsonValue(a[key], b[key]))
    );
  }
  return false;
}

/**
 * 从视图筛选推出新建记录必然满足的单元格：
 * 只展开根 all、all 子组和只有一项的 any；其余 any 整组跳过。
 * 同一列被要求成不同值时整列不填；只读、自动编号、生成列和不允许重复的列不填。
 */
export function buildFilterNewRowCells(input: FilterNewRowCellsInput): Readonly<Record<string, JsonValue>> {
  if (!input.filter) return {};
  const normalized = normalizeFilterToBaseFilter(input.filter);
  const columns = new Map(input.columns.map(column => [column.id, column]));
  const resolved = new Map<string, JsonValue>();
  const conflicted = new Set<string>();

  function add(columnId: string, value: JsonValue): void {
    const existing = resolved.get(columnId);
    if (existing === undefined) {
      resolved.set(columnId, value);
      return;
    }
    if (!sameJsonValue(existing, value)) conflicted.add(columnId);
  }

  function applyCondition(condition: SemanticRecordCondition): void {
    const column = columns.get(condition.fieldId);
    if (!column || !canCarryFilterValue(column)) return;
    const value = conditionCellValue(condition, column);
    if (value !== undefined) add(column.id, value);
  }

  function applyRelativeDate(condition: BaseRelativeDateCondition): void {
    if (condition.period !== 'today') return;
    const column = columns.get(condition.fieldId);
    if (!column || column.type !== 'date' || !canCarryFilterValue(column)) return;
    add(column.id, formatCalendarDateFromDate(input.today));
  }

  function visitTerm(term: ConditionGroup['terms'][number]): void {
    if ('terms' in term) visitGroup(term);
    else applyCondition(term);
  }

  function visitGroup(group: ConditionGroup): void {
    const terms = group.terms;
    const relativeDates = group.relativeDates ?? [];
    if (group.kind === 'all') {
      for (const term of terms) visitTerm(term);
      for (const relative of relativeDates) applyRelativeDate(relative);
      return;
    }
    // 只有一项的 any 等价于 all；多项、零项的 any 无法保证哪一项成立，整组跳过。
    if (terms.length + relativeDates.length !== 1) return;
    if (relativeDates.length === 1) applyRelativeDate(relativeDates[0]);
    else visitTerm(terms[0]);
  }

  visitGroup(normalized);
  const cells: Record<string, JsonValue> = {};
  for (const [columnId, value] of resolved) {
    if (!conflicted.has(columnId)) cells[columnId] = value;
  }
  return cells;
}
