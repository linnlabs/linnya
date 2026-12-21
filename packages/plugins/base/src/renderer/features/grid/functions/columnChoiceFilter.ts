import type { BaseFilter, BaseView } from '@plugin/base/shared';
import type { ColumnChoiceFilterChange, ColumnChoiceFilterState } from '../definitions/columnMenuTypes';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { isConditionGroup, normalizeFilterToBaseFilter } from './gridViewQuery';

function choiceOptionIds(column: BaseGridColumn): readonly string[] {
  if (column.type !== 'select' && column.type !== 'status' && column.type !== 'multi_select') return [];
  return (column.options ?? []).flatMap(option => (option.id === undefined ? [] : [option.id]));
}

/**
 * 读出这一列在列头菜单里的勾选状态。菜单只表达一件事：这一列属于所勾标签之一（或为空），并且与其他列的条件同时满足。
 * 已有条件超出这个范围时返回 null，菜单改为打开工具条的筛选面板，不把读不懂的条件显示成“没筛选”，也不改写它：
 * 这一列有多条条件、用了“不包含”或“不为空”、写在条件组里，或整张视图是“满足任一条件”
 * （那时再加一条只会让结果变多，与“按此列筛选”的意思相反）。
 */
export function readColumnChoiceFilter(
  filter: BaseView['filter'] | undefined,
  column: BaseGridColumn
): ColumnChoiceFilterState | null {
  const validIds = choiceOptionIds(column);
  if (validIds.length === 0) return null;
  const { kind, terms, relativeDates } = normalizeFilterToBaseFilter(filter);
  if (kind === 'any' && terms.length + (relativeDates?.length ?? 0) > 1) return null;

  let state: ColumnChoiceFilterState | undefined;
  for (const term of terms) {
    if (isConditionGroup(term)) {
      if (groupMentionsColumn(term, column.id)) return null;
      continue;
    }
    if (term.fieldId !== column.id) continue;
    if (state) return null;
    if (term.kind === 'empty') state = { optionIds: [], empty: true };
    else if (term.kind === 'any_of') state = { optionIds: term.optionIds, empty: false };
    else if (term.kind === 'equals' && typeof term.value === 'string') {
      state = { optionIds: [term.value], empty: false };
    } else return null;
  }
  // 只留还存在的标签：已删掉的标签在菜单里没有对应的一项，下次勾选时随之去掉。
  return state
    ? { ...state, optionIds: state.optionIds.filter(id => validIds.includes(id)) }
    : { optionIds: [], empty: false };
}

/** 按列头菜单的一次点击改写整份筛选；其他列的条件原样保留，这一列始终只有一条条件。 */
export function changeColumnChoiceFilter(
  filter: BaseView['filter'] | undefined,
  column: BaseGridColumn,
  change: ColumnChoiceFilterChange
): BaseFilter {
  const normalized = normalizeFilterToBaseFilter(filter);
  const current = readColumnChoiceFilter(filter, column);
  if (!current) return normalized;

  const next = nextChoiceState(current, change);
  const condition: BaseFilter['terms'][number] | null = next.empty
    ? { kind: 'empty', fieldId: column.id }
    : next.optionIds.length > 0
      ? { kind: 'any_of', fieldId: column.id, optionIds: [...next.optionIds] }
      : null;

  const isOwn = (term: BaseFilter['terms'][number]): boolean =>
    !isConditionGroup(term) && term.fieldId === column.id;
  const ownIndex = normalized.terms.findIndex(isOwn);
  const terms = normalized.terms.filter(term => !isOwn(term));
  // 改已有条件时留在原来的位置，工具条里的次序不跳动。
  if (condition) terms.splice(ownIndex < 0 ? terms.length : ownIndex, 0, condition);
  // 走到这里最多只剩一条条件是“任一”，与“全部”等价；统一写成“全部”，接着筛别的列才是收窄。
  return { ...normalized, kind: 'all', terms };
}

function nextChoiceState(
  current: ColumnChoiceFilterState,
  change: ColumnChoiceFilterChange
): ColumnChoiceFilterState {
  if (change.kind === 'clear') return { optionIds: [], empty: false };
  if (change.kind === 'empty') return { optionIds: [], empty: !current.empty };
  const { optionId } = change;
  return {
    empty: false,
    optionIds: current.optionIds.includes(optionId)
      ? current.optionIds.filter(id => id !== optionId)
      : [...current.optionIds, optionId],
  };
}

function groupMentionsColumn(
  group: Pick<BaseFilter, 'relativeDates'> & {
    readonly terms: readonly { readonly fieldId: string }[];
  },
  columnId: string
): boolean {
  return (
    group.terms.some(term => term.fieldId === columnId) ||
    (group.relativeDates ?? []).some(term => term.fieldId === columnId)
  );
}

/** 当前筛选用到的列，列头据此显示筛选标记。 */
export function filteredColumnIds(filter: BaseView['filter'] | undefined): ReadonlySet<string> {
  const { terms, relativeDates } = normalizeFilterToBaseFilter(filter);
  const ids = new Set((relativeDates ?? []).map(term => term.fieldId));
  for (const term of terms) {
    if (!isConditionGroup(term)) {
      ids.add(term.fieldId);
      continue;
    }
    for (const inner of term.terms) ids.add(inner.fieldId);
    for (const inner of term.relativeDates ?? []) ids.add(inner.fieldId);
  }
  return ids;
}
