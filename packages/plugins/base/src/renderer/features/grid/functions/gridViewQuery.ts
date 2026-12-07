import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type {
  BaseColumnTypeId,
  BaseFilter,
  BaseSort,
  BaseView,
  BaseViewOrder,
} from '@plugin/base/shared';
import { resolveFilter } from '../../../../shared/features/rowWindow/filter';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { isStructuredColumnType } from './cellValueParsing';

export const MAX_VIEW_SORTS = 3;

export type GridConditionKind = SemanticRecordCondition['kind'];
export type GridFilterTerm = BaseFilter['terms'][number];
export type GridConditionGroup = Extract<GridFilterTerm, { readonly terms: readonly unknown[] }>;

const EMPTY_OPS: readonly GridConditionKind[] = ['empty', 'not_empty'];
const TEXT_OPS: readonly GridConditionKind[] = [
  ...EMPTY_OPS,
  'equals',
  'not_equals',
  'contains',
  'not_contains',
];
const ORDERED_OPS: readonly GridConditionKind[] = [
  ...EMPTY_OPS,
  'equals',
  'not_equals',
  'gt',
  'lt',
  'between',
];

/**
 * 与后端 `queryCapabilities.ts` 完全对齐的列类型可用比较表。
 */
export const GRID_COLUMN_COMPARISONS: Readonly<
  Record<BaseColumnTypeId, readonly GridConditionKind[]>
> = {
  text: TEXT_OPS,
  url: TEXT_OPS,
  number: ORDERED_OPS,
  date: ORDERED_OPS,
  datetime: ORDERED_OPS,
  checkbox: [...EMPTY_OPS, 'checked', 'equals'],
  select: [...EMPTY_OPS, 'equals', 'any_of', 'none_of'],
  status: [...EMPTY_OPS, 'equals', 'any_of', 'none_of'],
  multi_select: [...EMPTY_OPS, 'any_of', 'none_of'],
  relation: [...EMPTY_OPS, 'references'],
  assignee: [...EMPTY_OPS, 'actor_is'],
  image: EMPTY_OPS,
  recurrence: EMPTY_OPS,
};

export function getAvailableComparisonsForColumn(
  typeId: BaseColumnTypeId
): readonly GridConditionKind[] {
  return GRID_COLUMN_COMPARISONS[typeId];
}

/** 分组只允许 9 种非结构化列（标量与多选），四种结构化列不可分组。 */
export function isColumnGroupable(typeId: BaseColumnTypeId): boolean {
  return !isStructuredColumnType(typeId);
}

/** 排序只允许 8 种标量列，多选与四种结构化列不可排序。 */
export function isColumnSortable(typeId: BaseColumnTypeId): boolean {
  return isColumnGroupable(typeId) && typeId !== 'multi_select';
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
  let total = 0;
  for (const term of normalized.terms) {
    total += isConditionGroup(term) ? term.terms.length : 1;
  }
  return total;
}

export function getComparisonMessageKey(kind: GridConditionKind): GridMessageKey {
  const map: Readonly<Record<GridConditionKind, GridMessageKey>> = {
    equals: 'base.grid.filter.op.equals',
    not_equals: 'base.grid.filter.op.not_equals',
    contains: 'base.grid.filter.op.contains',
    not_contains: 'base.grid.filter.op.not_contains',
    gt: 'base.grid.filter.op.gt',
    lt: 'base.grid.filter.op.lt',
    between: 'base.grid.filter.op.between',
    empty: 'base.grid.filter.op.empty',
    not_empty: 'base.grid.filter.op.not_empty',
    checked: 'base.grid.filter.op.checked',
    any_of: 'base.grid.filter.op.any_of',
    none_of: 'base.grid.filter.op.none_of',
    references: 'base.grid.filter.op.references',
    actor_is: 'base.grid.filter.op.actor_is',
  };
  return map[kind];
}

function defaultScalarValue(column: BaseGridColumn): string | number {
  if (column.type === 'number') return 0;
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
  if (column.type === 'text' || column.type === 'url') {
    return createConditionForOperator(column, 'contains');
  }
  if (column.type === 'checkbox') {
    return createConditionForOperator(column, 'checked');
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
  if (column.type === 'number' || column.type === 'date' || column.type === 'datetime') {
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

export function formatConditionSummary(
  condition: SemanticRecordCondition,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): string {
  const fieldLabel = column?.label ?? condition.fieldId;
  const opLabel = formatGridMessage(translate, getComparisonMessageKey(condition.kind));
  if (condition.kind === 'empty' || condition.kind === 'not_empty') {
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
    return `${fieldLabel} ${opLabel} ${String(condition.min)} ~ ${String(condition.max)}`;
  }
  if (condition.kind === 'any_of' || condition.kind === 'none_of') {
    const names = condition.optionIds.map(
      id => column?.options?.find(o => o.id === id)?.name ?? id
    );
    return `${fieldLabel} ${opLabel} ${names.join('、')}`;
  }
  if (condition.kind === 'references') {
    return `${fieldLabel} ${opLabel} ${condition.target.id}`;
  }
  if (condition.kind === 'actor_is') {
    const label =
      condition.actor.kind === 'external'
        ? formatGridMessage(translate, 'base.grid.filter.actorExternal')
        : condition.actor.id;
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
  const optionName =
    (column?.type === 'select' || column?.type === 'status') && typeof condition.value === 'string'
      ? column.options?.find(o => o.id === condition.value)?.name
      : undefined;
  return `${fieldLabel} ${opLabel} ${optionName ?? String(condition.value)}`;
}
