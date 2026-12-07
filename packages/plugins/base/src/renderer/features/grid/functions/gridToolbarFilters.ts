import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { BaseFilter, BaseView } from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatConditionSummary,
  isColumnGroupable,
  isConditionGroup,
  normalizeFilterToBaseFilter,
} from './gridViewQuery';

export const TOOLBAR_FILTER_ALL_VALUE = '__all__';
const OP_EMPTY_VALUE = 'op:empty';
const OP_NOT_EMPTY_VALUE = 'op:not_empty';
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
}

export interface GridToolbarConditionChipModel {
  readonly key: string;
  readonly text: string;
  readonly termIndex: number;
}

export interface GridToolbarGroupMenuModel {
  readonly label: string;
  readonly modelValue: string;
  readonly valueText: string | null;
  readonly activeText: string;
  readonly options: readonly CustomSelectOption<string>[];
}

function isDiscreteFilterColumn(column: BaseGridColumn): boolean {
  if (column.type === 'checkbox') return true;
  if (column.type === 'status' || column.type === 'select' || column.type === 'multi_select') {
    return Boolean(column.options && column.options.some(opt => typeof opt.id === 'string'));
  }
  return false;
}

function selectToolbarFilterColumns(columns: readonly BaseGridColumn[]): readonly BaseGridColumn[] {
  const discrete = columns.filter(isDiscreteFilterColumn);
  if (discrete.length > 0) {
    return discrete.slice(0, MAX_TOOLBAR_FILTER_MENUS);
  }
  return columns.length > 0 ? [columns[0]] : [];
}

function buildOptionsForColumn(
  column: BaseGridColumn,
  translate: GridTranslateFn
): readonly CustomSelectOption<string>[] {
  const options: CustomSelectOption<string>[] = [
    {
      value: TOOLBAR_FILTER_ALL_VALUE,
      text: formatGridMessage(translate, 'base.grid.filter.allOptions'),
    },
  ];
  if (column.type === 'checkbox') {
    options.push(
      { value: BOOL_TRUE_VALUE, text: formatGridMessage(translate, 'base.grid.checkbox.yes') },
      { value: BOOL_FALSE_VALUE, text: formatGridMessage(translate, 'base.grid.checkbox.no') },
      { value: OP_EMPTY_VALUE, text: formatGridMessage(translate, 'base.grid.filter.op.empty') }
    );
    return options;
  }
  if (column.type === 'status' || column.type === 'select' || column.type === 'multi_select') {
    for (const opt of column.options ?? []) {
      if (typeof opt.id !== 'string') continue;
      options.push({ value: `${OPTION_VALUE_PREFIX}${opt.id}`, text: opt.name });
    }
  }
  options.push(
    { value: OP_NOT_EMPTY_VALUE, text: formatGridMessage(translate, 'base.grid.filter.op.not_empty') },
    { value: OP_EMPTY_VALUE, text: formatGridMessage(translate, 'base.grid.filter.op.empty') }
  );
  return options;
}

function encodeConditionToMenuValue(
  column: BaseGridColumn,
  condition: SemanticRecordCondition
): string | null {
  if (condition.fieldId !== column.id) return null;
  if (condition.kind === 'empty') return OP_EMPTY_VALUE;
  if (condition.kind === 'not_empty') {
    return column.type === 'checkbox' ? null : OP_NOT_EMPTY_VALUE;
  }
  if (column.type === 'checkbox') {
    if (condition.kind === 'checked') {
      return condition.value ? BOOL_TRUE_VALUE : BOOL_FALSE_VALUE;
    }
    if (condition.kind === 'equals' && typeof condition.value === 'boolean') {
      return condition.value ? BOOL_TRUE_VALUE : BOOL_FALSE_VALUE;
    }
    return null;
  }
  if (column.type === 'status' || column.type === 'select') {
    if (condition.kind === 'equals' && typeof condition.value === 'string') {
      const exists = (column.options ?? []).some(opt => opt.id === condition.value);
      return exists ? `${OPTION_VALUE_PREFIX}${condition.value}` : null;
    }
    if (condition.kind === 'any_of' && condition.optionIds.length === 1) {
      const id = condition.optionIds[0];
      const exists = (column.options ?? []).some(opt => opt.id === id);
      return exists ? `${OPTION_VALUE_PREFIX}${id}` : null;
    }
    return null;
  }
  if (column.type === 'multi_select') {
    if (condition.kind === 'any_of' && condition.optionIds.length === 1) {
      const id = condition.optionIds[0];
      const exists = (column.options ?? []).some(opt => opt.id === id);
      return exists ? `${OPTION_VALUE_PREFIX}${id}` : null;
    }
    return null;
  }
  return null;
}

function decodeMenuValueToCondition(
  column: BaseGridColumn,
  selectedValue: string
): SemanticRecordCondition | null {
  if (selectedValue === TOOLBAR_FILTER_ALL_VALUE) return null;
  if (selectedValue === OP_EMPTY_VALUE) return { kind: 'empty', fieldId: column.id };
  if (selectedValue === OP_NOT_EMPTY_VALUE) return { kind: 'not_empty', fieldId: column.id };
  if (selectedValue === BOOL_TRUE_VALUE) return { kind: 'checked', fieldId: column.id, value: true };
  if (selectedValue === BOOL_FALSE_VALUE) {
    return { kind: 'checked', fieldId: column.id, value: false };
  }
  if (selectedValue.startsWith(OPTION_VALUE_PREFIX)) {
    const optionId = selectedValue.slice(OPTION_VALUE_PREFIX.length);
    if (!optionId) return null;
    if (column.type === 'multi_select') {
      return { kind: 'any_of', fieldId: column.id, optionIds: [optionId] };
    }
    return { kind: 'equals', fieldId: column.id, value: optionId };
  }
  return null;
}

/**
 * 将列定义与当前 `BaseFilter` 投影为 `@linnya/renderer-ui` `FilterMenu` 列表与 `FilterConditionChip` 列表。
 * 单列单选/勾选/空值条件绑定到对应 `FilterMenu`，其余条件（文本、范围、多选集合、嵌套组、任一组合等）
 * 统一投影为可清除的 `FilterConditionChip`，避免两套筛选界面并存。
 */
export function buildToolbarFilterView(
  columns: readonly BaseGridColumn[],
  rawFilter: BaseView['filter'] | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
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

    if (matchingIndices.length === 1) {
      const idx = matchingIndices[0];
      const term = filter.terms[idx];
      if (term && !isConditionGroup(term)) {
        const encoded = encodeConditionToMenuValue(column, term);
        if (encoded !== null) {
          modelValue = encoded;
          boundTermIndex = idx;
          boundIndices.add(idx);
        }
      }
    }

    const activeOption =
      modelValue === TOOLBAR_FILTER_ALL_VALUE
        ? null
        : options.find(opt => opt.value === modelValue) ?? null;
    const valueText = activeOption?.text ?? null;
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
    };
  });

  const colById = new Map(columns.map(col => [col.id, col]));
  const chips: GridToolbarConditionChipModel[] = [];
  filter.terms.forEach((term, termIndex) => {
    if (boundIndices.has(termIndex)) return;
    if (isConditionGroup(term)) {
      const inner = term.terms
        .map(child => formatConditionSummary(child, colById.get(child.fieldId), translate))
        .join(term.kind === 'any' ? ' / ' : ' & ');
      if (inner) {
        chips.push({ key: `g:${termIndex}`, text: `(${inner})`, termIndex });
      }
      return;
    }
    chips.push({
      key: `c:${termIndex}`,
      text: formatConditionSummary(term, colById.get(term.fieldId), translate),
      termIndex,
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
  boundTermIndex: number | null
): BaseFilter {
  const filter = normalizeFilterToBaseFilter(rawFilter);
  const nextCondition = decodeMenuValueToCondition(column, selectedValue);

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
  if (filter.kind === 'any' && filter.terms.length > 0) {
    const canWrap = filter.terms.every(term => !isConditionGroup(term));
    if (canWrap) {
      const leafTerms = filter.terms.filter(
        (term): term is SemanticRecordCondition => !isConditionGroup(term)
      );
      return {
        kind: 'all',
        terms: [{ kind: 'any', terms: leafTerms }, nextCondition],
      };
    }
  }

  return {
    kind: 'all',
    terms: [...filter.terms, nextCondition],
  };
}

/**
 * 将可分组列（9 种非结构化列）投影为 `@linnya/renderer-ui` `FilterMenu` 合同。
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
