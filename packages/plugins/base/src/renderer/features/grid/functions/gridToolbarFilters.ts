import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import {
  BASE_COLUMN_QUERY_CAPABILITIES,
  type BaseFilter,
  type BaseView,
} from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatConditionSummary,
  formatRelativeDateSummary,
  formatUnixMsForDisplay,
  getComparisonMessageKey,
  isColumnGroupable,
  isConditionGroup,
  normalizeFilterToBaseFilter,
  type GridFilterSummaryLabelResolvers,
} from './gridViewQuery';

export const TOOLBAR_FILTER_ALL_VALUE = '__all__';
const OP_EMPTY_VALUE = 'op:empty';
const OP_NOT_EMPTY_VALUE = 'op:not_empty';
const OP_LT_VALUE = 'op:lt';
const OP_GT_VALUE = 'op:gt';
const OP_DUE_VALUE = 'op:due';
const BOOL_TRUE_VALUE = 'bool:true';
const BOOL_FALSE_VALUE = 'bool:false';
const OPTION_VALUE_PREFIX = 'opt:';
const MAX_TOOLBAR_FILTER_MENUS = 6;

export interface GridToolbarFilterMenuModel {
  readonly column: BaseGridColumn;
  readonly label: string;
  readonly modelValue: string;
  readonly valueText: string | null;
  readonly activeText: string;
  readonly options: readonly CustomSelectOption<string>[];
  readonly boundTermIndex: number | null;
  /** 当绑定条件为周期列的早于/晚于时记录当前 Unix 毫秒，便于再次打开日期时间选择器预填。 */
  readonly activeTimestampMs: number | null;
}

export interface GridToolbarConditionChipModel {
  readonly key: string;
  readonly text: string;
  readonly termIndex: number;
  readonly relativeDateIndex?: number;
}

export interface GridToolbarGroupMenuModel {
  readonly label: string;
  readonly modelValue: string;
  readonly valueText: string | null;
  readonly activeText: string;
  readonly options: readonly CustomSelectOption<string>[];
}

function isToolbarFilterMenuColumn(column: BaseGridColumn): boolean {
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (comparisons.includes('checked')) return true;
  if (comparisons.includes('due')) return true;
  if (
    (comparisons.includes('equals') || comparisons.includes('any_of')) &&
    (column.type === 'status' || column.type === 'select' || column.type === 'multi_select')
  ) {
    return Boolean(column.options && column.options.some(opt => typeof opt.id === 'string'));
  }
  return false;
}

function selectToolbarFilterColumns(columns: readonly BaseGridColumn[]): readonly BaseGridColumn[] {
  const interactive = columns.filter(isToolbarFilterMenuColumn);
  if (interactive.length > 0) {
    return interactive.slice(0, MAX_TOOLBAR_FILTER_MENUS);
  }
  return columns.length > 0 ? [columns[0]] : [];
}

function buildOptionsForColumn(
  column: BaseGridColumn,
  translate: GridTranslateFn
): readonly CustomSelectOption<string>[] {
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  const options: CustomSelectOption<string>[] = [
    {
      value: TOOLBAR_FILTER_ALL_VALUE,
      text: formatGridMessage(translate, 'base.grid.filter.allOptions'),
    },
  ];
  if (comparisons.includes('checked')) {
    options.push(
      { value: BOOL_TRUE_VALUE, text: formatGridMessage(translate, 'base.grid.checkbox.yes') },
      { value: BOOL_FALSE_VALUE, text: formatGridMessage(translate, 'base.grid.checkbox.no') }
    );
    if (comparisons.includes('empty')) {
      options.push({
        value: OP_EMPTY_VALUE,
        text: formatGridMessage(translate, 'base.grid.filter.op.empty'),
      });
    }
    return options;
  }

  // 周期列按共享能力清单精确投影：为空、不为空、早于、晚于、已到期。
  if (comparisons.includes('due')) {
    for (const op of comparisons) {
      if (op === 'empty') {
        options.push({
          value: OP_EMPTY_VALUE,
          text: resolveGridText(translate, getComparisonMessageKey('empty', column.type)),
        });
      } else if (op === 'not_empty') {
        options.push({
          value: OP_NOT_EMPTY_VALUE,
          text: resolveGridText(translate, getComparisonMessageKey('not_empty', column.type)),
        });
      } else if (op === 'lt') {
        options.push({
          value: OP_LT_VALUE,
          text: resolveGridText(translate, getComparisonMessageKey('lt', column.type)),
        });
      } else if (op === 'gt') {
        options.push({
          value: OP_GT_VALUE,
          text: resolveGridText(translate, getComparisonMessageKey('gt', column.type)),
        });
      } else if (op === 'due') {
        options.push({
          value: OP_DUE_VALUE,
          text: resolveGridText(translate, getComparisonMessageKey('due', column.type)),
        });
      }
    }
    return options;
  }

  if (
    (comparisons.includes('equals') || comparisons.includes('any_of')) &&
    (column.type === 'status' || column.type === 'select' || column.type === 'multi_select')
  ) {
    for (const opt of column.options ?? []) {
      if (typeof opt.id !== 'string') continue;
      options.push({ value: `${OPTION_VALUE_PREFIX}${opt.id}`, text: opt.name });
    }
  }
  if (comparisons.includes('not_empty')) {
    options.push({
      value: OP_NOT_EMPTY_VALUE,
      text: formatGridMessage(translate, 'base.grid.filter.op.not_empty'),
    });
  }
  if (comparisons.includes('empty')) {
    options.push({
      value: OP_EMPTY_VALUE,
      text: formatGridMessage(translate, 'base.grid.filter.op.empty'),
    });
  }
  return options;
}

/** 仅当周期列选择了“早于”或“晚于”时需要弹出日期时间选择器填写 Unix 毫秒。 */
export function resolveDateTimeComparisonSelection(
  column: BaseGridColumn,
  selectedValue: string
): 'lt' | 'gt' | null {
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (!comparisons.includes('due')) return null;
  if (selectedValue === OP_LT_VALUE && comparisons.includes('lt')) return 'lt';
  if (selectedValue === OP_GT_VALUE && comparisons.includes('gt')) return 'gt';
  return null;
}

function encodeConditionToMenuValue(
  column: BaseGridColumn,
  condition: SemanticRecordCondition
): { readonly value: string; readonly timestampMs?: number } | null {
  if (condition.fieldId !== column.id) return null;
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (!comparisons.includes(condition.kind)) return null;

  if (condition.kind === 'empty') return { value: OP_EMPTY_VALUE };
  if (condition.kind === 'not_empty') {
    return comparisons.includes('checked') ? null : { value: OP_NOT_EMPTY_VALUE };
  }
  if (condition.kind === 'due') {
    return { value: OP_DUE_VALUE };
  }
  if (
    comparisons.includes('due') &&
    (condition.kind === 'lt' || condition.kind === 'gt') &&
    typeof condition.value === 'number'
  ) {
    return {
      value: condition.kind === 'lt' ? OP_LT_VALUE : OP_GT_VALUE,
      timestampMs: condition.value,
    };
  }
  if (comparisons.includes('checked')) {
    if (condition.kind === 'checked') {
      return { value: condition.value ? BOOL_TRUE_VALUE : BOOL_FALSE_VALUE };
    }
    if (condition.kind === 'equals' && typeof condition.value === 'boolean') {
      return { value: condition.value ? BOOL_TRUE_VALUE : BOOL_FALSE_VALUE };
    }
    return null;
  }
  if (column.type === 'status' || column.type === 'select') {
    if (condition.kind === 'equals' && typeof condition.value === 'string') {
      const exists = (column.options ?? []).some(opt => opt.id === condition.value);
      return exists ? { value: `${OPTION_VALUE_PREFIX}${condition.value}` } : null;
    }
    if (condition.kind === 'any_of' && condition.optionIds.length === 1) {
      const id = condition.optionIds[0];
      const exists = (column.options ?? []).some(opt => opt.id === id);
      return exists ? { value: `${OPTION_VALUE_PREFIX}${id}` } : null;
    }
    return null;
  }
  if (column.type === 'multi_select') {
    if (condition.kind === 'any_of' && condition.optionIds.length === 1) {
      const id = condition.optionIds[0];
      const exists = (column.options ?? []).some(opt => opt.id === id);
      return exists ? { value: `${OPTION_VALUE_PREFIX}${id}` } : null;
    }
    return null;
  }
  return null;
}

function decodeMenuValueToCondition(
  column: BaseGridColumn,
  selectedValue: string,
  nowMs: number
): SemanticRecordCondition | null {
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (selectedValue === TOOLBAR_FILTER_ALL_VALUE) return null;
  if (selectedValue === OP_EMPTY_VALUE && comparisons.includes('empty')) {
    return { kind: 'empty', fieldId: column.id };
  }
  if (selectedValue === OP_NOT_EMPTY_VALUE && comparisons.includes('not_empty')) {
    return { kind: 'not_empty', fieldId: column.id };
  }
  if (selectedValue === OP_DUE_VALUE && comparisons.includes('due')) {
    return { kind: 'due', fieldId: column.id, asOf: nowMs };
  }
  if (selectedValue === BOOL_TRUE_VALUE && comparisons.includes('checked')) {
    return { kind: 'checked', fieldId: column.id, value: true };
  }
  if (selectedValue === BOOL_FALSE_VALUE && comparisons.includes('checked')) {
    return { kind: 'checked', fieldId: column.id, value: false };
  }
  if (selectedValue.startsWith(OPTION_VALUE_PREFIX)) {
    const optionId = selectedValue.slice(OPTION_VALUE_PREFIX.length);
    if (!optionId) return null;
    if (!comparisons.includes('equals') && comparisons.includes('any_of')) {
      return { kind: 'any_of', fieldId: column.id, optionIds: [optionId] };
    }
    if (comparisons.includes('equals')) {
      return { kind: 'equals', fieldId: column.id, value: optionId };
    }
  }
  return null;
}

function replaceOrAppendCondition(
  filter: BaseFilter,
  nextCondition: SemanticRecordCondition | null,
  boundTermIndex: number | null
): BaseFilter {
  if (nextCondition === null) {
    if (boundTermIndex === null) return filter;
    return {
      ...filter,
      terms: filter.terms.filter((_, idx) => idx !== boundTermIndex),
    };
  }

  if (filter.kind === 'all' && boundTermIndex !== null) {
    return {
      ...filter,
      terms: filter.terms.map((term, idx) => (idx === boundTermIndex ? nextCondition : term)),
    };
  }

  // 若原筛选为 any 且含多个分支，将原分支包裹为嵌套组并附加新条件，确保新筛选以 AND 叠加。
  if (filter.kind === 'any' && (filter.terms.length > 0 || (filter.relativeDates?.length ?? 0) > 0)) {
    const canWrap = filter.terms.every(term => !isConditionGroup(term));
    if (canWrap) {
      const leafTerms = filter.terms.filter(
        (term): term is SemanticRecordCondition => !isConditionGroup(term)
      );
      const wrappedGroup = {
        kind: 'any' as const,
        terms: leafTerms,
        ...(filter.relativeDates && filter.relativeDates.length > 0
          ? { relativeDates: filter.relativeDates }
          : {}),
      };
      return {
        kind: 'all',
        terms: [wrappedGroup, nextCondition],
        ...(filter.relativeDates && filter.relativeDates.length > 0 ? { relativeDates: [] } : {}),
      };
    }
  }

  return {
    kind: 'all',
    terms: [...filter.terms, nextCondition],
    ...(filter.relativeDates !== undefined ? { relativeDates: filter.relativeDates } : {}),
  };
}

/**
 * 将列定义与当前 `BaseFilter` 投影为 `@linnya/renderer-ui` `FilterMenu` 列表与 `FilterConditionChip` 列表。
 * 单列单选/勾选/周期/空值条件绑定到对应 `FilterMenu`，其余条件统一投影为可清除的 `FilterConditionChip`。
 */
export function buildToolbarFilterView(
  columns: readonly BaseGridColumn[],
  rawFilter: BaseView['filter'] | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  labelResolvers?: GridFilterSummaryLabelResolvers
): {
  readonly menus: readonly GridToolbarFilterMenuModel[];
  readonly chips: readonly GridToolbarConditionChipModel[];
} {
  const filter = normalizeFilterToBaseFilter(rawFilter);
  const menuColumns = selectToolbarFilterColumns(columns);
  const boundIndices = new Set<number>();

  // 只有在根为“满足全部（all）”时，单个根条件才与独立 FilterMenu 等价。
  const rootIndicesByField = new Map<string, number[]>();
  if (filter.kind === 'all') {
    filter.terms.forEach((term, idx) => {
      if (isConditionGroup(term)) return;
      const list = rootIndicesByField.get(term.fieldId);
      if (list) list.push(idx);
      else rootIndicesByField.set(term.fieldId, [idx]);
    });
  }

  const menus: GridToolbarFilterMenuModel[] = menuColumns.map(column => {
    const options = buildOptionsForColumn(column, translate);
    const matchingIndices = rootIndicesByField.get(column.id) ?? [];
    let modelValue = TOOLBAR_FILTER_ALL_VALUE;
    let boundTermIndex: number | null = null;
    let activeTimestampMs: number | null = null;

    if (matchingIndices.length === 1) {
      const idx = matchingIndices[0];
      const term = filter.terms[idx];
      if (term && !isConditionGroup(term)) {
        const encoded = encodeConditionToMenuValue(column, term);
        if (encoded !== null) {
          modelValue = encoded.value;
          boundTermIndex = idx;
          activeTimestampMs = encoded.timestampMs ?? null;
          boundIndices.add(idx);
        }
      }
    }

    const activeOption =
      modelValue === TOOLBAR_FILTER_ALL_VALUE
        ? null
        : options.find(opt => opt.value === modelValue) ?? null;
    const activeOptionText = activeOption?.text ?? null;
    const valueText: string | null =
      activeOptionText === null
        ? null
        : activeTimestampMs !== null
          ? `${activeOptionText} ${formatUnixMsForDisplay(activeTimestampMs)}`
          : activeOptionText;
    const activeText =
      valueText === null
        ? column.label
        : formatGridMessage(translate, 'base.grid.filter.activeFormat', {
            field: column.label,
            value: valueText,
          });

    return {
      column,
      label: column.label,
      modelValue,
      valueText,
      activeText,
      options,
      boundTermIndex,
      activeTimestampMs,
    };
  });

  const colById = new Map(columns.map(col => [col.id, col]));
  const chips: GridToolbarConditionChipModel[] = [];
  filter.terms.forEach((term, termIndex) => {
    if (boundIndices.has(termIndex)) return;
    if (isConditionGroup(term)) {
      const innerParts = [
        ...term.terms.map(child =>
          formatConditionSummary(child, colById.get(child.fieldId), translate, labelResolvers)
        ),
        ...(term.relativeDates ?? []).map(rel =>
          formatRelativeDateSummary(rel, colById.get(rel.fieldId), translate)
        ),
      ];
      const inner = innerParts.join(term.kind === 'any' ? ' / ' : ' & ');
      if (inner) {
        chips.push({ key: `g:${termIndex}`, text: `(${inner})`, termIndex });
      }
      return;
    }
    chips.push({
      key: `c:${termIndex}`,
      text: formatConditionSummary(term, colById.get(term.fieldId), translate, labelResolvers),
      termIndex,
    });
  });

  (filter.relativeDates ?? []).forEach((rel, relativeDateIndex) => {
    chips.push({
      key: `rd:${relativeDateIndex}`,
      text: formatRelativeDateSummary(rel, colById.get(rel.fieldId), translate),
      termIndex: -1,
      relativeDateIndex,
    });
  });

  return { menus, chips };
}

/**
 * 响应某个 `FilterMenu` 的选项变更或清除，输出新的 `BaseFilter`。
 */
export function applyToolbarFilterMenuSelection(
  rawFilter: BaseView['filter'] | undefined,
  column: BaseGridColumn,
  selectedValue: string,
  boundTermIndex: number | null,
  nowMs = Date.now()
): BaseFilter {
  const filter = normalizeFilterToBaseFilter(rawFilter);
  const nextCondition = decodeMenuValueToCondition(column, selectedValue, nowMs);
  return replaceOrAppendCondition(filter, nextCondition, boundTermIndex);
}

/**
 * 将周期列“早于 / 晚于”选择的 Unix 毫秒写入 `BaseFilter`。
 */
export function applyToolbarDateTimeFilterSelection(
  rawFilter: BaseView['filter'] | undefined,
  column: BaseGridColumn,
  kind: 'lt' | 'gt',
  timestampMs: number,
  boundTermIndex: number | null
): BaseFilter {
  const filter = normalizeFilterToBaseFilter(rawFilter);
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  if (!comparisons.includes(kind) || !Number.isFinite(timestampMs)) {
    return filter;
  }
  return replaceOrAppendCondition(
    filter,
    { kind, fieldId: column.id, value: Math.round(timestampMs) },
    boundTermIndex
  );
}

/**
 * 将所有可分组列（严格按共享 `BASE_COLUMN_QUERY_CAPABILITIES` 的 `groupable` 决定，含关系列、排除周期列）
 * 投影为 `@linnya/renderer-ui` `FilterMenu` 合同。
 */
export function buildToolbarGroupMenu(
  columns: readonly BaseGridColumn[],
  group: BaseView['group'],
  translate: GridTranslateFn = defaultGridMessageTranslate
): GridToolbarGroupMenuModel {
  const groupable = columns.filter(col => isColumnGroupable(col.type));
  const activeCol = group ? groupable.find(col => col.id === group.columnId) ?? null : null;
  const label = formatGridMessage(translate, 'base.grid.toolbar.group');
  const options: CustomSelectOption<string>[] = [
    {
      value: TOOLBAR_FILTER_ALL_VALUE,
      text: formatGridMessage(translate, 'base.grid.group.none'),
    },
    ...groupable.map(col => ({ value: col.id, text: col.label })),
  ];
  const valueText = activeCol?.label ?? null;
  const activeText =
    valueText === null
      ? label
      : formatGridMessage(translate, 'base.grid.filter.activeFormat', {
          field: label,
          value: valueText,
        });
  return {
    label,
    modelValue: activeCol?.id ?? TOOLBAR_FILTER_ALL_VALUE,
    valueText,
    activeText,
    options,
  };
}
