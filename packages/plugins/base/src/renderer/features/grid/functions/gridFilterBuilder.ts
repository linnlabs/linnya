import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import {
  dateStorageOf,
  isNumberStorageColumn,
  type BaseFilter,
  type BaseRelativeDateCondition,
} from '@plugin/base/shared';
import type { JsonValue } from '@app/schemas';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
} from './cellEditorRegistrations';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatCalendarDateFromDate,
  formatDateTimeDisplay,
  formatLocalIsoInstant,
} from './cellValueParsing';
import {
  GRID_RELATIVE_DATE_PERIODS,
  getAvailableComparisonsForColumn,
  isConditionGroup,
  isRollingRelativeDatePeriod,
  normalizeFilterToBaseFilter,
  parseRelativeDatePeriodFromOperator,
  supportsRelativeDateFilter,
  toRelativeDateOperator,
  type GridConditionGroup,
  type GridConditionKind,
  type GridFilterOperator,
} from './gridViewQuery';

import type { GridFilterDraftRow } from '../definitions/gridFilterDraft';
import { compileFilterDraftEntry } from './gridFilterConditionCompiler';

/** 数字存储的列按格子草稿的写法回显筛选值（百分比 0.25 显示 25），与编译时的解析对称。 */
function conditionValueText(column: BaseGridColumn | undefined, value: JsonValue): string {
  if (column && typeof value === 'number' && isNumberStorageColumn(column.type))
    return resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, column.type).toDraft(
      value,
      { column }
    );
  return String(value);
}
export type { CompileFilterDraftResult, CompileFilterEntryResult, GridFilterDraftRow } from '../definitions/gridFilterDraft';
export { compileFilterDraftEntry, compileFilterDraftToCondition } from './gridFilterConditionCompiler';

const DEFAULT_RELATIVE_DAYS = '7';

export function getAvailableFilterOperatorsForColumn(
  columnType: BaseGridColumn['type']
): readonly GridFilterOperator[] {
  const base: readonly GridFilterOperator[] = getAvailableComparisonsForColumn(columnType);
  if (!supportsRelativeDateFilter(columnType)) return base;
  return [...base, ...GRID_RELATIVE_DATE_PERIODS.map(toRelativeDateOperator)];
}

export function isValueFreeOperator(kind: GridFilterOperator): boolean {
  if (kind === 'empty' || kind === 'not_empty' || kind === 'due') return true;
  const relPeriod = parseRelativeDatePeriodFromOperator(kind);
  return relPeriod !== null && !isRollingRelativeDatePeriod(relPeriod);
}

function defaultDateText(nowMs: number): string {
  return formatCalendarDateFromDate(new Date(nowMs));
}

function defaultDateTimeText(nowMs: number): string {
  const d = new Date(nowMs);
  d.setSeconds(0, 0);
  return formatDateTimeDisplay(formatLocalIsoInstant(d));
}

function pickInitialOperatorForColumn(column: BaseGridColumn): GridConditionKind {
  const comparisons = getAvailableComparisonsForColumn(column.type);
  if (comparisons.includes('contains')) return 'contains';
  if (comparisons.includes('checked')) return 'checked';
  if (comparisons.includes('due')) return 'due';
  if (column.type === 'select' || column.type === 'status' || column.type === 'multi_select') {
    const hasOptions = Boolean(column.options?.some(opt => typeof opt.id === 'string'));
    if (hasOptions && comparisons.includes('any_of')) return 'any_of';
    if (hasOptions && comparisons.includes('equals')) return 'equals';
    return comparisons.includes('not_empty') ? 'not_empty' : comparisons[0];
  }
  if (comparisons.includes('equals')) return 'equals';
  if (comparisons.includes('references')) return 'references';
  if (comparisons.includes('actor_is')) return 'actor_is';
  return comparisons.includes('not_empty') ? 'not_empty' : comparisons[0];
}

function firstValidOptionId(column: BaseGridColumn | undefined): readonly string[] {
  const first = column?.options?.find(opt => typeof opt.id === 'string')?.id;
  return first ? [first] : [];
}

/**
 * 为指定列新建一条带默认比较符与默认草稿值的筛选行。
 */
export function createFilterDraftForColumn(
  column: BaseGridColumn,
  draftId: string,
  nowMs = Date.now()
): GridFilterDraftRow {
  const kind = pickInitialOperatorForColumn(column);
  const dateType = dateStorageOf(column.type);
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  const textValue =
    dateType === 'date'
      ? dateSeed
      : dateType === 'datetime' || column.type === 'recurrence'
        ? dateTimeSeed
        : '';
  return {
    id: draftId,
    fieldId: column.id,
    kind,
    textValue,
    minText: dateType === 'date' ? dateSeed : dateType === 'datetime' ? dateTimeSeed : '',
    maxText: dateType === 'date' ? dateSeed : dateType === 'datetime' ? dateTimeSeed : '',
    boolValue: true,
    optionIds: firstValidOptionId(column),
    targetKind: 'record',
    targetId: '',
    actorKind: 'user',
    actorId: '',
    asOfMs: Math.round(nowMs),
    relativeDaysText: DEFAULT_RELATIVE_DAYS,
  };
}

/**
 * 将已持久化的相对日期条件解码为筛选面板可编辑草稿行。
 */
export function relativeDateConditionToFilterDraft(
  condition: BaseRelativeDateCondition,
  column: BaseGridColumn | undefined,
  draftId: string,
  nowMs = Date.now()
): GridFilterDraftRow {
  const dateType = dateStorageOf(column?.type);
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  return {
    id: draftId,
    fieldId: condition.fieldId,
    kind: toRelativeDateOperator(condition.period),
    textValue: dateType === 'datetime' ? dateTimeSeed : dateSeed,
    minText: dateType === 'datetime' ? dateTimeSeed : dateSeed,
    maxText: dateType === 'datetime' ? dateTimeSeed : dateSeed,
    boolValue: true,
    optionIds: firstValidOptionId(column),
    targetKind: 'record',
    targetId: '',
    actorKind: 'user',
    actorId: '',
    asOfMs: Math.round(nowMs),
    relativeDaysText: 'days' in condition ? String(condition.days) : DEFAULT_RELATIVE_DAYS,
  };
}

/**
 * 将已持久化的 `SemanticRecordCondition` 解码为筛选面板可编辑草稿行。
 */
export function conditionToFilterDraft(
  condition: SemanticRecordCondition,
  column: BaseGridColumn | undefined,
  draftId: string,
  nowMs = Date.now()
): GridFilterDraftRow {
  const dateType = dateStorageOf(column?.type);
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  const base: GridFilterDraftRow = {
    id: draftId,
    fieldId: condition.fieldId,
    kind: condition.kind,
    textValue: '',
    minText: dateType === 'date' ? dateSeed : dateType === 'datetime' ? dateTimeSeed : '',
    maxText: dateType === 'date' ? dateSeed : dateType === 'datetime' ? dateTimeSeed : '',
    boolValue: true,
    optionIds: firstValidOptionId(column),
    targetKind: 'record',
    targetId: '',
    actorKind: 'user',
    actorId: '',
    asOfMs: Math.round(nowMs),
    relativeDaysText: DEFAULT_RELATIVE_DAYS,
  };

  switch (condition.kind) {
    case 'empty':
    case 'not_empty':
      return base;
    case 'due':
      return { ...base, asOfMs: condition.asOf };
    case 'checked':
      return { ...base, boolValue: condition.value };
    case 'equals':
      if (typeof condition.value === 'boolean') {
        return { ...base, boolValue: condition.value };
      }
      if (
        (column?.type === 'select' || column?.type === 'status') &&
        typeof condition.value === 'string'
      ) {
        return { ...base, optionIds: [condition.value] };
      }
      if (dateType === 'datetime' && typeof condition.value === 'string') {
        return { ...base, textValue: formatDateTimeDisplay(condition.value) };
      }
      return { ...base, textValue: conditionValueText(column, condition.value) };
    case 'not_equals':
    case 'gt':
    case 'lt':
      if (column?.type === 'recurrence' && typeof condition.value === 'number') {
        return {
          ...base,
          textValue: formatDateTimeDisplay(formatLocalIsoInstant(new Date(condition.value))),
        };
      }
      if (dateType === 'datetime' && typeof condition.value === 'string') {
        return { ...base, textValue: formatDateTimeDisplay(condition.value) };
      }
      return { ...base, textValue: conditionValueText(column, condition.value) };
    case 'contains':
    case 'not_contains':
      return { ...base, textValue: condition.value };
    case 'between':
      return {
        ...base,
        minText:
          dateType === 'datetime' && typeof condition.min === 'string'
            ? formatDateTimeDisplay(condition.min)
            : conditionValueText(column, condition.min),
        maxText:
          dateType === 'datetime' && typeof condition.max === 'string'
            ? formatDateTimeDisplay(condition.max)
            : conditionValueText(column, condition.max),
      };
    case 'any_of':
    case 'none_of':
      return { ...base, optionIds: [...condition.optionIds] };
    case 'references':
      return {
        ...base,
        targetKind: condition.target.kind,
        targetId: condition.target.id,
      };
    case 'actor_is':
      if (!('id' in condition.actor)) {
        return { ...base, actorKind: condition.actor.kind, actorId: '' };
      }
      return { ...base, actorKind: condition.actor.kind, actorId: condition.actor.id };
  }
}

/**
 * 切换草稿行的目标列时重置比较符与值草稿，避免跨列类型残留不兼容值。
 */
export function switchFilterDraftField(
  draft: GridFilterDraftRow,
  nextColumn: BaseGridColumn,
  nowMs = Date.now()
): GridFilterDraftRow {
  return createFilterDraftForColumn(nextColumn, draft.id, nowMs);
}

/**
 * 切换同一列上的比较符时尽可能保留已填写的值（如从等于切到大于，或从包含任一切到不包含任一）。
 */
export function switchFilterDraftOperator(
  draft: GridFilterDraftRow,
  column: BaseGridColumn,
  nextKind: GridFilterOperator,
  nowMs = Date.now()
): GridFilterDraftRow {
  const available = getAvailableFilterOperatorsForColumn(column.type);
  if (!available.includes(nextKind)) return draft;
  const next: GridFilterDraftRow = {
    ...draft,
    kind: nextKind,
  };
  const relPeriod = parseRelativeDatePeriodFromOperator(nextKind);
  if (relPeriod) {
    if (isRollingRelativeDatePeriod(relPeriod) && !draft.relativeDaysText.trim()) {
      return { ...next, relativeDaysText: DEFAULT_RELATIVE_DAYS };
    }
    return next;
  }
  if (nextKind === 'due') {
    return { ...next, asOfMs: Math.round(nowMs) };
  }
  if (nextKind === 'between') {
    const fallback =
      draft.textValue.trim() ||
      (dateStorageOf(column.type) === 'date'
        ? defaultDateText(nowMs)
        : dateStorageOf(column.type) === 'datetime'
          ? defaultDateTimeText(nowMs)
          : '');
    return {
      ...next,
      minText: draft.minText || fallback,
      maxText: draft.maxText || fallback,
    };
  }
  if ((nextKind === 'lt' || nextKind === 'gt') && column.type === 'recurrence' && !draft.textValue) {
    return { ...next, textValue: defaultDateTimeText(nowMs) };
  }
  if (
    (nextKind === 'equals' || nextKind === 'any_of' || nextKind === 'none_of') &&
    (column.type === 'select' || column.type === 'status' || column.type === 'multi_select') &&
    draft.optionIds.length === 0
  ) {
    return { ...next, optionIds: firstValidOptionId(column) };
  }
  return next;
}

/**
 * 将 `BaseFilter` 拆解为“条件行草稿 + 保留的一层子组”，不丢失外部（CLI 或快捷菜单）创建的子组条件。
 */
export function decomposeFilterToDrafts(
  rawFilter: BaseFilter | undefined,
  columns: readonly BaseGridColumn[],
  nextId: () => string,
  nowMs = Date.now()
): {
  readonly kind: BaseFilter['kind'];
  readonly drafts: readonly GridFilterDraftRow[];
  readonly preservedGroups: readonly GridConditionGroup[];
} {
  const normalized = normalizeFilterToBaseFilter(rawFilter);
  const colById = new Map(columns.map(col => [col.id, col]));
  const drafts: GridFilterDraftRow[] = [];
  const preservedGroups: GridConditionGroup[] = [];

  for (const term of normalized.terms) {
    if (isConditionGroup(term)) {
      preservedGroups.push(term);
    } else {
      drafts.push(conditionToFilterDraft(term, colById.get(term.fieldId), nextId(), nowMs));
    }
  }
  for (const rel of normalized.relativeDates ?? []) {
    drafts.push(relativeDateConditionToFilterDraft(rel, colById.get(rel.fieldId), nextId(), nowMs));
  }

  return {
    kind: normalized.kind,
    drafts,
    preservedGroups,
  };
}

/**
 * 将面板中的有效草稿行与保留子组重新拼装成符合后端合同的 `BaseFilter`。
 */
export function buildFilterFromDrafts(
  kind: BaseFilter['kind'],
  drafts: readonly GridFilterDraftRow[],
  preservedGroups: readonly GridConditionGroup[],
  columns: readonly BaseGridColumn[],
  translate: GridTranslateFn = defaultGridMessageTranslate,
  options?: { readonly includeEmptyRelativeDates?: boolean }
): BaseFilter {
  const colById = new Map(columns.map(col => [col.id, col]));
  const validTerms: BaseFilter['terms'][number][] = [...preservedGroups];
  const validRelativeDates: BaseRelativeDateCondition[] = [];
  for (const draft of drafts) {
    const compiled = compileFilterDraftEntry(draft, colById.get(draft.fieldId), translate);
    if (!compiled.ok) continue;
    if (compiled.target === 'relativeDate') {
      validRelativeDates.push(compiled.condition);
    } else {
      validTerms.push(compiled.condition);
    }
  }
  if (validRelativeDates.length > 0 || options?.includeEmptyRelativeDates) {
    return { kind, terms: validTerms, relativeDates: validRelativeDates };
  }
  return { kind, terms: validTerms };
}
