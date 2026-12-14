import type { CustomSelectOption } from '@linnya/renderer-ui';
import { BASE_COLUMN_TYPE_IDS, type BaseColumnTypeId } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { buildColumnMenuOptions, type ColumnMenuOptionsInput } from './columnMenuOptions';
import { columnSortLabels } from './columnMenuRegistry';
import { buildColumnMenuActions, buildColumnMenuQueryActions } from './gridColumnMenu';
import { isColumnSortable } from './gridViewQuery';

type Generation = 'submenu' | 'image' | null;

/** 一行写一种列类型的菜单：专属项、能否排序 / 筛选 / 分组、生成入口。 */
interface ExpectedMenu {
  readonly special: readonly string[];
  readonly sort: boolean;
  readonly filter: boolean;
  readonly group: boolean;
  readonly generation: Generation;
}

const EXPECTED: Readonly<Record<BaseColumnTypeId, ExpectedMenu>> = {
  text: { special: [], sort: true, filter: true, group: true, generation: 'submenu' },
  number: { special: [], sort: true, filter: true, group: true, generation: null },
  currency: { special: [], sort: true, filter: true, group: true, generation: null },
  percent: { special: [], sort: true, filter: true, group: true, generation: null },
  rating: { special: [], sort: true, filter: true, group: true, generation: null },
  date: { special: [], sort: true, filter: true, group: true, generation: null },
  datetime: { special: [], sort: true, filter: true, group: true, generation: null },
  checkbox: { special: [], sort: true, filter: true, group: true, generation: null },
  url: { special: [], sort: true, filter: true, group: true, generation: 'submenu' },
  phone: { special: [], sort: true, filter: true, group: true, generation: null },
  email: { special: [], sort: true, filter: true, group: true, generation: null },
  color: { special: [], sort: true, filter: true, group: false, generation: null },
  autonumber: { special: [], sort: true, filter: true, group: false, generation: null },
  select: { special: [], sort: true, filter: true, group: true, generation: 'submenu' },
  multi_select: { special: [], sort: false, filter: true, group: true, generation: 'submenu' },
  status: { special: [], sort: true, filter: true, group: true, generation: 'submenu' },
  relation: { special: [], sort: false, filter: true, group: true, generation: null },
  image: { special: [], sort: false, filter: true, group: false, generation: 'image' },
  // 文件列的“确认整列链接”只在还有待确认链接时出现，见下一条用例。
  file: { special: [], sort: true, filter: true, group: false, generation: 'submenu' },
  assignee: { special: [], sort: false, filter: true, group: false, generation: null },
  recurrence: { special: [], sort: true, filter: true, group: false, generation: null },
};

const SORT_LABELS: Readonly<Record<BaseColumnTypeId, readonly [string, string] | null>> = {
  text: ['A → Z', 'Z → A'],
  url: ['A → Z', 'Z → A'],
  email: ['A → Z', 'Z → A'],
  file: ['A → Z', 'Z → A'],
  color: ['A → Z', 'Z → A'],
  number: ['1 → 9', '9 → 1'],
  currency: ['1 → 9', '9 → 1'],
  percent: ['1 → 9', '9 → 1'],
  rating: ['1 → 9', '9 → 1'],
  autonumber: ['1 → 9', '9 → 1'],
  phone: ['0 → 9', '9 → 0'],
  date: ['最早 → 最晚', '最晚 → 最早'],
  datetime: ['最早 → 最晚', '最晚 → 最早'],
  checkbox: ['未勾选在前', '已勾选在前'],
  select: ['按选项顺序', '按选项倒序'],
  status: ['按选项顺序', '按选项倒序'],
  recurrence: ['下次执行最早在前', '下次执行最晚在前'],
  multi_select: null,
  relation: null,
  image: null,
  assignee: null,
};

function menuFor(column: BaseGridColumn, overrides: Partial<ColumnMenuOptionsInput> = {}) {
  const translate = defaultGridMessageTranslate;
  return buildColumnMenuOptions({
    column,
    columnActions: buildColumnMenuActions({
      column,
      columnIndex: 1,
      isTitleColumn: false,
      visibleColumnCount: 3,
      frozenColumnCount: 1,
      hasColumnOperations: true,
      hasSaveViewColumns: true,
      translate,
    }),
    queryActions: buildColumnMenuQueryActions({ column, translate }),
    canCreateAiColumn: true,
    hasGenerationPort: true,
    generationHeaderState: null,
    pendingFileLinks: { count: 0, confirmLabel: '确认整列链接' },
    translate,
    ...overrides,
  });
}

/** 把菜单按分隔线切成组，每项取样式类名的后缀（例如 action-edit、special-numberFormat）。 */
function sectionsOf(options: readonly CustomSelectOption<string>[]): string[][] {
  const sections: string[][] = [[]];
  for (const option of options) {
    if (option.isSeparator) sections.push([]);
    else sections[sections.length - 1].push(option.className?.replace('base-grid__menu-opt--', '') ?? '');
  }
  return sections;
}

function expectedSections(expected: ExpectedMenu): string[][] {
  const sections: string[][] = [
    expected.special.map(id => `special-${id}`),
    ['action-edit'],
    ['action-insertLeft', 'action-insertRight', 'action-duplicate', 'action-hide', 'action-freeze'],
    expected.sort ? ['query-sortAsc', 'query-sortDesc'] : [],
    [...(expected.filter ? ['query-filterBy'] : []), ...(expected.group ? ['query-groupBy'] : [])],
    expected.generation === 'submenu'
      ? ['gen-submenu']
      : expected.generation === 'image'
        ? ['gen-createImage']
        : [],
    ['action-delete'],
  ];
  return sections.filter(section => section.length > 0);
}

describe('column menu composition by column type', () => {
  it.each(BASE_COLUMN_TYPE_IDS)('%s column menu follows the registered composition', type => {
    const column: BaseGridColumn = { id: 'c1', label: '列', type, width: 140 };
    const menu = menuFor(column);
    expect(sectionsOf(menu.options)).toEqual(expectedSections(EXPECTED[type]));
    // 每个可点的叶子项都能分派到一个命令。
    const leaves = menu.options.flatMap(option => option.children ?? [option]);
    for (const leaf of leaves) {
      if (leaf.isSeparator || leaf.value === 'gen:submenu') continue;
      expect(menu.commands.has(String(leaf.value))).toBe(true);
    }
  });

  it.each(BASE_COLUMN_TYPE_IDS)('%s column sort items say how that type orders values', type => {
    const column: BaseGridColumn = { id: 'c1', label: '列', type, width: 140 };
    const labels = buildColumnMenuQueryActions({ column, translate: defaultGridMessageTranslate })
      .filter(item => item.id === 'sortAsc' || item.id === 'sortDesc')
      .map(item => item.label);
    expect(labels).toEqual(SORT_LABELS[type] ?? []);
    // 说法登记与后端校验用的能力表必须一致：能排序的都有说法，不能排序的都没有。
    expect(columnSortLabels(type, defaultGridMessageTranslate) !== null).toBe(isColumnSortable(type));
  });

  it('puts the file confirmation first while links still wait for confirmation', () => {
    const column: BaseGridColumn = { id: 'c1', label: '附件', type: 'file', width: 140 };
    const menu = menuFor(column, { pendingFileLinks: { count: 2, confirmLabel: '确认整列链接' } });
    expect(sectionsOf(menu.options)[0]).toEqual(['special-file-confirm']);
    expect(menu.commands.get('special:file-confirm')).toEqual({ kind: 'confirmFileLinks' });
  });
});
