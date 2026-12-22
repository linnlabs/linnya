import type { CustomSelectOption } from '@linnya/renderer-ui';
import { BASE_COLUMN_TYPE_IDS, type BaseColumnTypeId } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  buildColumnMenuOptions,
  buildColumnMenuQueryActions,
  type ColumnMenuOptionsInput,
} from './columnMenuOptions';
import { columnSortLabels } from './columnMenuRegistry';
import { buildColumnMenuActions } from './gridColumnMenu';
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
  text: { special: ['wrap'], sort: true, filter: true, group: true, generation: 'submenu' },
  number: { special: ['numberFormat'], sort: true, filter: true, group: true, generation: null },
  currency: { special: ['currency', 'decimals', 'grouping'], sort: true, filter: true, group: true, generation: null },
  percent: { special: ['decimals', 'percentDisplay'], sort: true, filter: true, group: true, generation: null },
  rating: { special: ['ratingMax', 'ratingIcon'], sort: true, filter: true, group: true, generation: null },
  date: { special: ['dateFormat'], sort: true, filter: true, group: true, generation: null },
  datetime: { special: ['dateFormat', 'timeFormat'], sort: true, filter: true, group: true, generation: null },
  checkbox: { special: [], sort: true, filter: true, group: true, generation: null },
  url: { special: ['urlDisplay'], sort: true, filter: true, group: true, generation: 'submenu' },
  phone: { special: [], sort: true, filter: true, group: true, generation: null },
  email: { special: [], sort: true, filter: true, group: true, generation: null },
  color: { special: ['colorDisplay'], sort: false, filter: true, group: false, generation: null },
  autonumber: { special: ['numbering'], sort: true, filter: true, group: false, generation: null },
  select: { special: ['choiceDisplay', 'editOptions'], sort: true, filter: true, group: true, generation: 'submenu' },
  multi_select: { special: ['choiceDisplay', 'editOptions'], sort: false, filter: true, group: true, generation: 'submenu' },
  status: { special: ['choiceDisplay', 'editOptions'], sort: true, filter: true, group: true, generation: 'submenu' },
  relation: { special: [], sort: false, filter: true, group: true, generation: null },
  image: { special: [], sort: false, filter: true, group: false, generation: 'image' },
  // 文件列的“确认整列链接”只在还有待确认链接时出现，见下一条用例。
  file: { special: [], sort: true, filter: true, group: false, generation: 'submenu' },
  assignee: { special: [], sort: false, filter: true, group: false, generation: null },
  recurrence: { special: ['recurrenceDisplay'], sort: true, filter: true, group: false, generation: null },
  created_time: { special: ['dateFormat', 'timeFormat'], sort: true, filter: true, group: false, generation: null },
  modified_time: { special: ['dateFormat', 'timeFormat'], sort: true, filter: true, group: false, generation: null },
  modified_by: { special: [], sort: false, filter: true, group: false, generation: null },
};

const SORT_LABELS: Readonly<Record<BaseColumnTypeId, readonly [string, string] | null>> = {
  text: ['A → Z', 'Z → A'],
  url: ['A → Z', 'Z → A'],
  email: ['A → Z', 'Z → A'],
  file: ['A → Z', 'Z → A'],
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
  color: null,
  created_time: ['最早 → 最晚', '最晚 → 最早'],
  modified_time: ['最早 → 最晚', '最晚 → 最早'],
  modified_by: null,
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

  it('leaves out setting items when the host cannot change column definitions', () => {
    const column: BaseGridColumn = { id: 'c1', label: '金额', type: 'number', width: 140 };
    const menu = menuFor(column, {
      columnActions: buildColumnMenuActions({
        column,
        columnIndex: 1,
        isTitleColumn: false,
        visibleColumnCount: 3,
        frozenColumnCount: 1,
        hasColumnOperations: false,
        hasSaveViewColumns: true,
      }),
    });
    expect(menu.options.some(option => option.className?.includes('--special-'))).toBe(false);
  });

  it.each([
    // [当前小数位, 子菜单里的小数位各项, 选中的项]
    [2, ['整数', '1 位小数', '2 位小数'], '2 位小数'],
    [undefined, ['自动', '整数', '1 位小数', '2 位小数'], '自动'],
    [4, ['整数', '1 位小数', '2 位小数', '4 位小数'], '4 位小数'],
  ] as const)(
    'number format submenu lists the current decimals %s even when it is not a standard choice',
    (decimalPlaces, labels, selected) => {
      const column: BaseGridColumn = {
        id: 'c1',
        label: '金额',
        type: 'number',
        width: 140,
        settings: { useGrouping: true, ...(decimalPlaces === undefined ? {} : { decimalPlaces }) },
      };
      const submenu = menuFor(column).options.find(
        option => option.className === 'base-grid__menu-opt--special-numberFormat'
      );
      const children = submenu?.children ?? [];
      const decimals = children.filter(child => child.className?.includes('--special-decimals-'));
      expect(decimals.map(child => child.text)).toEqual(labels);
      expect(decimals.filter(child => child.selected).map(child => child.text)).toEqual([selected]);
      // 示例按这一列的千分位真算，和格子里将来的样子一致。
      expect(decimals.find(child => child.text === '2 位小数')?.shortcut).toBe('1,234,567.89');
      // 千分位是开关项，开着时也选中；“更多格式…”进编辑列对话框的格式一节。
      expect(children.find(child => child.className?.endsWith('special-grouping'))?.selected).toBe(true);
      expect(menuFor(column).commands.get('special:moreFormats')).toEqual({
        kind: 'editColumn',
        section: 'format',
      });
    }
  );

  it('puts the file confirmation first while links still wait for confirmation', () => {
    const column: BaseGridColumn = { id: 'c1', label: '附件', type: 'file', width: 140 };
    const menu = menuFor(column, { pendingFileLinks: { count: 2, confirmLabel: '确认整列链接' } });
    expect(sectionsOf(menu.options)[0]).toEqual(['special-file-confirm']);
    expect(menu.commands.get('special:file-confirm')).toEqual({ kind: 'confirmFileLinks' });
  });
});

describe('format submenu examples', () => {
  /** 子菜单里每项的“名称 + 右侧示例”，示例用 2026-12-14、14:30、1234567.891。 */
  function submenuRows(column: BaseGridColumn, submenuClass: string): string[] {
    const submenu = menuFor(column).options.find(
      option => option.className === `base-grid__menu-opt--special-${submenuClass}`
    );
    return (submenu?.children ?? []).filter(child => !child.isSeparator).map(child =>
      [child.text, child.shortcut].filter(Boolean).join(' ')
    );
  }

  it('shows each date and time format with the same sample day and time as the confirmed preview', () => {
    const datetime: BaseGridColumn = { id: 'c_dt', label: '开始', type: 'datetime', width: 160 };
    expect(submenuRows(datetime, 'dateFormat')).toEqual([
      '标准 2026-12-14',
      '斜杠 2026/12/14',
      '长格式 2026年12月14日',
      '美式 12/14/2026',
      '欧式 14/12/2026',
      '相对 今天 / 3 天后',
    ]);
    expect(submenuRows(datetime, 'timeFormat')).toEqual(['24 小时 14:30', '12 小时 下午 2:30']);
  });

  it('lists abbreviation next to the thousands separator with its sample', () => {
    const budget: BaseGridColumn = { id: 'c_n', label: '预算', type: 'number', width: 160 };
    expect(submenuRows(budget, 'numberFormat')).toEqual([
      '自动 1234567.891',
      '整数 1234568',
      '1 位小数 1234567.9',
      '2 位小数 1234567.89',
      '千分位',
      '大数缩写 123.5万',
      '更多格式…',
    ]);
  });
});

describe('relation column “links to” item', () => {
  const link: BaseGridColumn = { id: 'c_rel', label: '前置任务', type: 'relation', width: 160 };

  it('puts a clickable item that opens the target table at the top of the menu', () => {
    const table = { id: 'tbl_tasks', name: '任务表' };
    const menu = menuFor(link, { relationTarget: { kind: 'table', table } });
    const [first] = menu.options;
    expect(first).toMatchObject({ text: '关联到：任务表' });
    expect(first.disabled).toBeUndefined();
    expect(menu.commands.get(String(first.value))).toEqual({ kind: 'openRelationTable', table });
  });

  it('greys out the item for unrestricted columns and deleted targets', () => {
    for (const [state, text] of [
      [{ kind: 'any' }, '关联到：任意表'],
      [{ kind: 'deleted' }, '关联到：目标已删除'],
    ] as const) {
      const menu = menuFor(link, { relationTarget: state });
      expect(menu.options[0]).toMatchObject({ text, disabled: true });
      expect(menu.commands.has(String(menu.options[0].value))).toBe(false);
    }
  });
});
