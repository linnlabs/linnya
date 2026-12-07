import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import {
  BASE_COLUMN_QUERY_CAPABILITIES,
  type BaseColumnTypeId,
  type BaseFilter,
  type BaseRelativeDateCondition,
  type BaseSort,
  type BaseView,
  type BaseViewOrder,
} from '@plugin/base/shared';
import { resolveFilter } from '../../../../shared/features/rowWindow/filter';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
  type GridSharedFallbackKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatDateTimeDisplay, formatLocalIsoInstant } from './cellValueParsing';

export const MAX_VIEW_SORTS = 3;

export type GridConditionKind = SemanticRecordCondition['kind'];
export type GridRelativeDatePeriod = BaseRelativeDateCondition['period'];
export type GridRelativeDateOperator = `relative:${GridRelativeDatePeriod}`;
export type GridFilterOperator = GridConditionKind | GridRelativeDateOperator;
export type GridFilterTerm = BaseFilter['terms'][number];
export type GridConditionGroup = Extract<GridFilterTerm, { readonly terms: readonly unknown[] }>;

export const GRID_RELATIVE_DATE_PERIODS: readonly GridRelativeDatePeriod[] = [
  'today',
  'this_week',
  'this_month',
  'overdue',
  'next_days',
  'past_days',
];

export function supportsRelativeDateFilter(typeId: BaseColumnTypeId): boolean {
  return typeId === 'date' || typeId === 'datetime';
}

export function isRelativeDateOperator(op: GridFilterOperator): op is GridRelativeDateOperator {
  return op.startsWith('relative:');
}

export function parseRelativeDatePeriodFromOperator(
  op: GridFilterOperator
): GridRelativeDatePeriod | null {
  if (!isRelativeDateOperator(op)) return null;
  const raw = op.slice('relative:'.length);
  return (GRID_RELATIVE_DATE_PERIODS as readonly string[]).includes(raw)
    ? (raw as GridRelativeDatePeriod)
    : null;
}

export function toRelativeDateOperator(period: GridRelativeDatePeriod): GridRelativeDateOperator {
  return `relative:${period}`;
}

export function isRollingRelativeDatePeriod(
  period: GridRelativeDatePeriod
): period is 'next_days' | 'past_days' {
  return period === 'next_days' || period === 'past_days';
}

/**
 * 直接从共享 `BASE_COLUMN_QUERY_CAPABILITIES` 投影各列可用比较清单，避免前端另行维护一份能力表。
 */
export const GRID_COLUMN_COMPARISONS: Readonly<
  Record<BaseColumnTypeId, readonly GridConditionKind[]>
> = {
  text: BASE_COLUMN_QUERY_CAPABILITIES.text.comparisons,
  url: BASE_COLUMN_QUERY_CAPABILITIES.url.comparisons,
  number: BASE_COLUMN_QUERY_CAPABILITIES.number.comparisons,
  date: BASE_COLUMN_QUERY_CAPABILITIES.date.comparisons,
  datetime: BASE_COLUMN_QUERY_CAPABILITIES.datetime.comparisons,
  checkbox: BASE_COLUMN_QUERY_CAPABILITIES.checkbox.comparisons,
  select: BASE_COLUMN_QUERY_CAPABILITIES.select.comparisons,
  status: BASE_COLUMN_QUERY_CAPABILITIES.status.comparisons,
  multi_select: BASE_COLUMN_QUERY_CAPABILITIES.multi_select.comparisons,
  relation: BASE_COLUMN_QUERY_CAPABILITIES.relation.comparisons,
  assignee: BASE_COLUMN_QUERY_CAPABILITIES.assignee.comparisons,
  image: BASE_COLUMN_QUERY_CAPABILITIES.image.comparisons,
  recurrence: BASE_COLUMN_QUERY_CAPABILITIES.recurrence.comparisons,
};

export function getAvailableComparisonsForColumn(
  typeId: BaseColumnTypeId
): readonly GridConditionKind[] {
  return BASE_COLUMN_QUERY_CAPABILITIES[typeId].comparisons;
}

/** 是否允许分组完全以共享 `BASE_COLUMN_QUERY_CAPABILITIES` 为准。 */
export function isColumnGroupable(typeId: BaseColumnTypeId): boolean {
  return BASE_COLUMN_QUERY_CAPABILITIES[typeId].groupable;
}

/** 是否允许排序完全以共享 `BASE_COLUMN_QUERY_CAPABILITIES` 为准。 */
export function isColumnSortable(typeId: BaseColumnTypeId): boolean {
  return BASE_COLUMN_QUERY_CAPABILITIES[typeId].sortable;
}

/** 表内查找仅覆盖文本与网址列（与后端 `source.find` 合同一致）。 */
export function isColumnFindable(typeId: BaseColumnTypeId): boolean {
  return typeId === 'text' || typeId === 'url';
}

export function isConditionGroup(term: GridFilterTerm): term is GridConditionGroup {
  return 'terms' in term;
}

/** 统一把新版 `BaseFilter` 与历史 `BaseLegacyFilter` 归一化成可编辑的 `BaseFilter`。 */
export function normalizeFilterToBaseFilter(filter: BaseView['filter'] | undefined): BaseFilter {
  if (!filter) return { kind: 'all', terms: [] };
  if (!('conditions' in filter)) return filter;
  return resolveFilter(
    filter,
    () => true,
    () => {}
  );
}

export function countFilterConditions(filter: BaseView['filter'] | undefined): number {
  const normalized = normalizeFilterToBaseFilter(filter);
  let total = normalized.relativeDates?.length ?? 0;
  for (const term of normalized.terms) {
    total += isConditionGroup(term)
      ? term.terms.length + (term.relativeDates?.length ?? 0)
      : 1;
  }
  return total;
}

function isTemporalColumnType(typeId: BaseColumnTypeId | undefined): boolean {
  return typeId === 'date' || typeId === 'datetime' || typeId === 'recurrence';
}

export function getComparisonMessageKey(
  kind: GridFilterOperator,
  columnType?: BaseColumnTypeId
): GridMessageKey | GridSharedFallbackKey {
  if (isRelativeDateOperator(kind)) {
    const relPeriod = parseRelativeDatePeriodFromOperator(kind) ?? 'today';
    return `base.grid.filter.rel.${relPeriod}`;
  }
  if (kind === 'lt' && isTemporalColumnType(columnType)) {
    return 'base.grid.filter.op.before';
  }
  if (kind === 'gt' && isTemporalColumnType(columnType)) {
    return 'base.grid.filter.op.after';
  }
  return `base.grid.filter.op.${kind}`;
}

export function formatRelativeDateSummary(
  condition: BaseRelativeDateCondition,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): string {
  const fieldLabel = column?.label ?? condition.fieldId;
  if (condition.period === 'next_days') {
    const suffix = formatGridMessage(translate, 'base.grid.filter.rel.next_daysSummary', {
      days: condition.days,
    });
    return `${fieldLabel} ${suffix}`;
  }
  if (condition.period === 'past_days') {
    const suffix = formatGridMessage(translate, 'base.grid.filter.rel.past_daysSummary', {
      days: condition.days,
    });
    return `${fieldLabel} ${suffix}`;
  }
  const periodLabel = formatGridMessage(translate, `base.grid.filter.rel.${condition.period}`);
  return `${fieldLabel} ${periodLabel}`;
}

/** 将 Unix 毫秒时间戳格式化为与日期时间列一致的本地可读时刻。 */
export function formatUnixMsForDisplay(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) return String(timestampMs);
  return formatDateTimeDisplay(formatLocalIsoInstant(new Date(timestampMs)));
}

function defaultScalarValue(column: BaseGridColumn): string | number {
  if (column.type === 'number') return 0;
  if (column.type === 'recurrence') return Date.now();
  if (column.type === 'select' || column.type === 'status') {
    return column.options?.[0]?.id ?? '';
  }
  return '';
}

export function createConditionForOperator(
  column: BaseGridColumn,
  kind: GridConditionKind
): SemanticRecordCondition {
  const fieldId = column.id;
  switch (kind) {
    case 'empty':
    case 'not_empty':
      return { kind, fieldId };
    case 'contains':
    case 'not_contains':
      return { kind, fieldId, value: '' };
    case 'due':
      return { kind, fieldId, asOf: Date.now() };
    case 'checked':
      return { kind: 'checked', fieldId, value: true };
    case 'equals':
      if (column.type === 'checkbox') return { kind: 'equals', fieldId, value: true };
      return { kind: 'equals', fieldId, value: defaultScalarValue(column) };
    case 'not_equals':
    case 'gt':
    case 'lt':
      return { kind, fieldId, value: defaultScalarValue(column) };
    case 'between': {
      const seed = column.type === 'number' ? 0 : '';
      return { kind: 'between', fieldId, min: seed, max: seed };
    }
    case 'any_of':
    case 'none_of': {
      const firstId = column.options?.[0]?.id;
      return { kind, fieldId, optionIds: firstId ? [firstId] : [] };
    }
    case 'references':
      return { kind: 'references', fieldId, target: { kind: 'record', id: '' } };
    case 'actor_is':
      return { kind: 'actor_is', fieldId, actor: { kind: 'user', id: '' } };
  }
}

export function createDefaultConditionForColumn(column: BaseGridColumn): SemanticRecordCondition {
  const ops = getAvailableComparisonsForColumn(column.type);
  if (ops.includes('contains')) {
    return createConditionForOperator(column, 'contains');
  }
  if (ops.includes('checked')) {
    return createConditionForOperator(column, 'checked');
  }
  if (ops.includes('due')) {
    return createConditionForOperator(column, 'due');
  }
  if (column.type === 'select' || column.type === 'status') {
    return column.options && column.options.length > 0
      ? createConditionForOperator(column, 'equals')
      : createConditionForOperator(column, 'not_empty');
  }
  if (column.type === 'multi_select') {
    return column.options && column.options.length > 0
      ? createConditionForOperator(column, 'any_of')
      : createConditionForOperator(column, 'not_empty');
  }
  if (ops.includes('equals')) {
    return createConditionForOperator(column, 'equals');
  }
  return createConditionForOperator(column, ops.includes('not_empty') ? 'not_empty' : ops[0]);
}

export function buildBaseViewOrder(
  sorts: readonly BaseSort[],
  columns: readonly BaseGridColumn[]
): BaseViewOrder {
  const colById = new Map(columns.map(c => [c.id, c]));
  const seen = new Set<string>();
  const valid: BaseSort[] = [];
  for (const item of sorts) {
    if (valid.length >= MAX_VIEW_SORTS) break;
    if (seen.has(item.columnId)) continue;
    const col = colById.get(item.columnId);
    if (!col || !isColumnSortable(col.type)) continue;
    seen.add(item.columnId);
    valid.push({ columnId: item.columnId, direction: item.direction });
  }
  if (valid.length === 0) {
    return { hasSort: false, sorts: [] };
  }
  const [first, ...rest] = valid;
  return { hasSort: true, sorts: [first, ...rest] };
}

/**
 * 将指定列以升序/降序设为首要排序，保留其余合法排序并沿用 `buildBaseViewOrder` 的去重与上限。
 */
export function applyColumnSortToOrder(
  currentSorts: readonly BaseSort[],
  columnId: string,
  direction: 'asc' | 'desc',
  columns: readonly BaseGridColumn[]
): BaseViewOrder {
  const rest = currentSorts.filter(item => item.columnId !== columnId);
  return buildBaseViewOrder([{ columnId, direction }, ...rest], columns);
}

export interface GridFilterSummaryLabelResolvers {
  readonly resolveRelationTargetLabel?: (
    columnId: string,
    target: { readonly kind: 'record' | 'document'; readonly id: string }
  ) => string | undefined;
  readonly resolveAssigneeLabel?: (
    actor:
      | { readonly kind: 'user' | 'agent'; readonly id: string }
      | { readonly kind: 'external' }
  ) => string | undefined;
}

export function formatConditionSummary(
  condition: SemanticRecordCondition,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  labelResolvers?: GridFilterSummaryLabelResolvers
): string {
  const fieldLabel = column?.label ?? condition.fieldId;
  const opLabel = resolveGridText(translate, getComparisonMessageKey(condition.kind, column?.type));
  if (condition.kind === 'empty' || condition.kind === 'not_empty' || condition.kind === 'due') {
    return `${fieldLabel} ${opLabel}`;
  }
  if (condition.kind === 'checked') {
    const val = formatGridMessage(
      translate,
      condition.value ? 'base.grid.checkbox.yes' : 'base.grid.checkbox.no'
    );
    return `${fieldLabel} ${opLabel} ${val}`;
  }
  if (condition.kind === 'between') {
    const minText =
      column?.type === 'datetime' && typeof condition.min === 'string'
        ? formatDateTimeDisplay(condition.min)
        : String(condition.min);
    const maxText =
      column?.type === 'datetime' && typeof condition.max === 'string'
        ? formatDateTimeDisplay(condition.max)
        : String(condition.max);
    return `${fieldLabel} ${opLabel} ${minText} ~ ${maxText}`;
  }
  if (condition.kind === 'any_of' || condition.kind === 'none_of') {
    const names = condition.optionIds.map(
      id => column?.options?.find(o => o.id === id)?.name ?? id
    );
    return `${fieldLabel} ${opLabel} ${names.join('、')}`;
  }
  if (condition.kind === 'references') {
    const resolved = labelResolvers
      ?.resolveRelationTargetLabel?.(condition.fieldId, condition.target)
      ?.trim();
    return `${fieldLabel} ${opLabel} ${resolved || condition.target.id}`;
  }
  if (condition.kind === 'actor_is') {
    const resolved = labelResolvers?.resolveAssigneeLabel?.(condition.actor)?.trim();
    const label =
      resolved ||
      (condition.actor.kind === 'external'
        ? formatGridMessage(translate, 'base.grid.filter.actorExternal')
        : condition.actor.kind === 'user' && condition.actor.id === 'local'
          ? formatGridMessage(translate, 'base.grid.filter.actorLocal')
          : condition.actor.id);
    return `${fieldLabel} ${opLabel} ${label}`;
  }
  if (!('value' in condition)) {
    return `${fieldLabel} ${opLabel}`;
  }
  if (typeof condition.value === 'boolean') {
    const val = formatGridMessage(
      translate,
      condition.value ? 'base.grid.checkbox.yes' : 'base.grid.checkbox.no'
    );
    return `${fieldLabel} ${opLabel} ${val}`;
  }
  if (
    column?.type === 'recurrence' &&
    (condition.kind === 'lt' || condition.kind === 'gt') &&
    typeof condition.value === 'number'
  ) {
    return `${fieldLabel} ${opLabel} ${formatUnixMsForDisplay(condition.value)}`;
  }
  if (column?.type === 'datetime' && typeof condition.value === 'string') {
    return `${fieldLabel} ${opLabel} ${formatDateTimeDisplay(condition.value)}`;
  }
  const optionName =
    (column?.type === 'select' || column?.type === 'status') && typeof condition.value === 'string'
      ? column.options?.find(o => o.id === condition.value)?.name
      : undefined;
  return `${fieldLabel} ${opLabel} ${optionName ?? String(condition.value)}`;
}
