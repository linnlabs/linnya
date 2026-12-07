import { semanticInstantMillis } from '@app/schemas';
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import {
  BASE_COLUMN_QUERY_CAPABILITIES,
  type BaseFilter,
  type BaseRelativeDateCondition,
} from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatCalendarDateFromDate,
  formatDateTimeDisplay,
  formatLocalIsoInstant,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
  parseNumberCellInput,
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

export interface GridFilterDraftRow {
  readonly id: string;
  readonly fieldId: string;
  readonly kind: GridFilterOperator;
  readonly textValue: string;
  readonly minText: string;
  readonly maxText: string;
  readonly boolValue: boolean;
  readonly optionIds: readonly string[];
  readonly targetKind: 'record' | 'document';
  readonly targetId: string;
  readonly actorKind: 'user' | 'agent' | 'external';
  readonly actorId: string;
  readonly asOfMs: number;
  readonly relativeDaysText: string;
}

export type CompileFilterDraftResult =
  | { readonly ok: true; readonly condition: SemanticRecordCondition }
  | { readonly ok: false; readonly message: string };

export type CompileFilterEntryResult =
  | { readonly ok: true; readonly target: 'term'; readonly condition: SemanticRecordCondition }
  | { readonly ok: true; readonly target: 'relativeDate'; readonly condition: BaseRelativeDateCondition }
  | { readonly ok: false; readonly message: string };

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
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  const textValue =
    column.type === 'date'
      ? dateSeed
      : column.type === 'datetime' || column.type === 'recurrence'
        ? dateTimeSeed
        : '';
  return {
    id: draftId,
    fieldId: column.id,
    kind,
    textValue,
    minText: column.type === 'date' ? dateSeed : column.type === 'datetime' ? dateTimeSeed : '',
    maxText: column.type === 'date' ? dateSeed : column.type === 'datetime' ? dateTimeSeed : '',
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
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  return {
    id: draftId,
    fieldId: condition.fieldId,
    kind: toRelativeDateOperator(condition.period),
    textValue: column?.type === 'datetime' ? dateTimeSeed : dateSeed,
    minText: column?.type === 'datetime' ? dateTimeSeed : dateSeed,
    maxText: column?.type === 'datetime' ? dateTimeSeed : dateSeed,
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
  const dateSeed = defaultDateText(nowMs);
  const dateTimeSeed = defaultDateTimeText(nowMs);
  const base: GridFilterDraftRow = {
    id: draftId,
    fieldId: condition.fieldId,
    kind: condition.kind,
    textValue: '',
    minText: column?.type === 'date' ? dateSeed : column?.type === 'datetime' ? dateTimeSeed : '',
    maxText: column?.type === 'date' ? dateSeed : column?.type === 'datetime' ? dateTimeSeed : '',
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
      if (column?.type === 'datetime' && typeof condition.value === 'string') {
        return { ...base, textValue: formatDateTimeDisplay(condition.value) };
      }
      return { ...base, textValue: String(condition.value) };
    case 'not_equals':
    case 'gt':
    case 'lt':
      if (column?.type === 'recurrence' && typeof condition.value === 'number') {
        return {
          ...base,
          textValue: formatDateTimeDisplay(formatLocalIsoInstant(new Date(condition.value))),
        };
      }
      if (column?.type === 'datetime' && typeof condition.value === 'string') {
        return { ...base, textValue: formatDateTimeDisplay(condition.value) };
      }
      return { ...base, textValue: String(condition.value) };
    case 'contains':
    case 'not_contains':
      return { ...base, textValue: condition.value };
    case 'between':
      return {
        ...base,
        minText:
          column?.type === 'datetime' && typeof condition.min === 'string'
            ? formatDateTimeDisplay(condition.min)
            : String(condition.min),
        maxText:
          column?.type === 'datetime' && typeof condition.max === 'string'
            ? formatDateTimeDisplay(condition.max)
            : String(condition.max),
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
      if (condition.actor.kind === 'external') {
        return { ...base, actorKind: 'external', actorId: '' };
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
      (column.type === 'date'
        ? defaultDateText(nowMs)
        : column.type === 'datetime'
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
 * 统一编译单条筛选草稿（普通条件或相对日期条件）。
 */
export function compileFilterDraftEntry(
  draft: GridFilterDraftRow,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): CompileFilterEntryResult {
  const relPeriod = parseRelativeDatePeriodFromOperator(draft.kind);
  if (relPeriod) {
    if (!column || !supportsRelativeDateFilter(column.type)) {
      return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
    }
    if (isRollingRelativeDatePeriod(relPeriod)) {
      const raw = draft.relativeDaysText.trim();
      if (!/^\d+$/.test(raw)) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.rel.invalidDays'),
        };
      }
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.rel.invalidDays'),
        };
      }
      return {
        ok: true,
        target: 'relativeDate',
        condition: { fieldId: column.id, period: relPeriod, days: parsed },
      };
    }
    return {
      ok: true,
      target: 'relativeDate',
      condition: { fieldId: column.id, period: relPeriod },
    };
  }
  const termResult = compileFilterDraftToCondition(draft, column, translate);
  if (!termResult.ok) return termResult;
  return { ok: true, target: 'term', condition: termResult.condition };
}

/**
 * 严格按共享 `BASE_COLUMN_QUERY_CAPABILITIES` 与后端 `validateRecordCondition` 合同校验草稿行，
 * 只有完全合法的条件才输出为 `SemanticRecordCondition`，避免向后端发出 `invalid_query`。
 */
export function compileFilterDraftToCondition(
  draft: GridFilterDraftRow,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): CompileFilterDraftResult {
  if (!column) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }
  if (parseRelativeDatePeriodFromOperator(draft.kind) !== null) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }
  const termKind = draft.kind as GridConditionKind;
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (!comparisons.includes(termKind)) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }

  switch (termKind) {
    case 'empty':
    case 'not_empty':
      return { ok: true, condition: { kind: termKind, fieldId: column.id } };

    case 'due':
      return {
        ok: true,
        condition: { kind: 'due', fieldId: column.id, asOf: Math.round(draft.asOfMs) },
      };

    case 'checked':
      return { ok: true, condition: { kind: 'checked', fieldId: column.id, value: draft.boolValue } };

    case 'contains':
    case 'not_contains': {
      if (draft.textValue.length === 0) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
        };
      }
      return {
        ok: true,
        condition: { kind: termKind, fieldId: column.id, value: draft.textValue },
      };
    }

    case 'equals':
    case 'not_equals':
    case 'gt':
    case 'lt': {
      if (column.type === 'checkbox') {
        if (termKind !== 'equals') {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'equals', fieldId: column.id, value: draft.boolValue },
        };
      }
      if (column.type === 'text' || column.type === 'url') {
        if (draft.textValue.length === 0) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: draft.textValue },
        };
      }
      if (column.type === 'number') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseNumberCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'number') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (column.type === 'date') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (column.type === 'datetime') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateTimeCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (column.type === 'recurrence') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateTimeCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        const date = parseInstantToLocalDate(parsed.value);
        if (!date || !Number.isSafeInteger(date.getTime())) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.validation.invalidDateTime'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: Math.round(date.getTime()) },
        };
      }
      if (column.type === 'select' || column.type === 'status') {
        const chosen = draft.optionIds[0];
        const valid =
          typeof chosen === 'string' && Boolean(column.options?.some(opt => opt.id === chosen));
        if (!valid) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.selectOptionsPlaceholder'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: chosen },
        };
      }
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
      };
    }

    case 'between': {
      if (column.type === 'number') {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseNumberCellInput(draft.minText);
        const maxRes = parseNumberCellInput(draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'number') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'number') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        if (minRes.value > maxRes.value) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      if (column.type === 'date') {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseDateCellInput(draft.minText);
        const maxRes = parseDateCellInput(draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'string') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'string') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        if (minRes.value > maxRes.value) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      if (column.type === 'datetime') {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseDateTimeCellInput(draft.minText);
        const maxRes = parseDateTimeCellInput(draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'string') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'string') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        const minMs = semanticInstantMillis(minRes.value);
        const maxMs = semanticInstantMillis(maxRes.value);
        if (minMs === null || maxMs === null) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.validation.invalidDateTime'),
          };
        }
        if (minMs > maxMs) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
      };
    }

    case 'any_of':
    case 'none_of': {
      const validIds = new Set(
        (column.options ?? []).map(opt => opt.id).filter((id): id is string => typeof id === 'string')
      );
      const selected = Array.from(new Set(draft.optionIds.filter(id => validIds.has(id))));
      if (selected.length === 0) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectOptionsPlaceholder'),
        };
      }
      return {
        ok: true,
        condition: { kind: termKind, fieldId: column.id, optionIds: selected },
      };
    }

    case 'references': {
      const targetId = draft.targetId.trim();
      if (!targetId) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectTargetPlaceholder'),
        };
      }
      return {
        ok: true,
        condition: {
          kind: 'references',
          fieldId: column.id,
          target: { kind: draft.targetKind, id: targetId },
        },
      };
    }

    case 'actor_is': {
      if (draft.actorKind === 'external') {
        return {
          ok: true,
          condition: { kind: 'actor_is', fieldId: column.id, actor: { kind: 'external' } },
        };
      }
      const actorId = draft.actorId.trim();
      if (!actorId) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectAssigneePlaceholder'),
        };
      }
      return {
        ok: true,
        condition: {
          kind: 'actor_is',
          fieldId: column.id,
          actor: { kind: draft.actorKind, id: actorId },
        },
      };
    }
  }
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
