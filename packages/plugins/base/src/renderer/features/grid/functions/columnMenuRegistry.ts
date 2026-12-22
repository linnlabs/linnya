import type { BaseColumnTypeId } from '@plugin/base/shared';
import {
  formatColumnMenuMessage,
  type ColumnMenuMessageKey,
} from '../definitions/columnMenuMessages';
import type {
  GridColumnMenuSpecialNode,
  GridRelationTargetState,
} from '../definitions/columnMenuTypes';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  autonumberSettings,
  choiceSettings,
  colorSettings,
  currencySettings,
  dateSettings,
  dateTimeSettings,
  numberSettings,
  percentSettings,
  ratingSettings,
  recurrenceSettings,
  textSettings,
  urlSettings,
} from './columnMenuSettings';
import { relationTargetLabel } from './relationTarget';

/** 生成某一列专属菜单项时能用到的信息。 */
export interface ColumnMenuSpecialContext {
  readonly column: BaseGridColumn;
  readonly translate: GridTranslateFn;
  /** 宿主提供了列管理能力（改格式、编辑列）；没有时只剩不写列定义的专属项。 */
  readonly canEditColumn: boolean;
  /** 文件列还等你确认的链接条数，以及确认项的文字（文字随平台不同，由调用方按平台取好）。 */
  readonly pendingFileLinks: { readonly count: number; readonly confirmLabel: string };
  /** 关联列的目标表；不是关联列、或调用方不读目标表时省略，菜单就不出“关联到”。 */
  readonly relationTarget?: GridRelationTargetState;
}

/**
 * 排序两项的说法。说法要说出这一类型的值实际怎么排：
 * 复选框按 0/1 排，升序就是未勾选在前；单选和状态按选项在列里的次序排，不按名字；周期按下次执行时刻排。
 */
export type ColumnSortLabelKind =
  | 'alpha'
  | 'number'
  | 'digits'
  | 'date'
  | 'checkbox'
  | 'option'
  | 'recurrence';

const SORT_LABEL_KEYS: Readonly<
  Record<ColumnSortLabelKind, { readonly asc: ColumnMenuMessageKey; readonly desc: ColumnMenuMessageKey }>
> = {
  alpha: { asc: 'base.grid.sort.label.alphaAsc', desc: 'base.grid.sort.label.alphaDesc' },
  number: { asc: 'base.grid.sort.label.numberAsc', desc: 'base.grid.sort.label.numberDesc' },
  digits: { asc: 'base.grid.sort.label.digitsAsc', desc: 'base.grid.sort.label.digitsDesc' },
  date: { asc: 'base.grid.sort.label.dateAsc', desc: 'base.grid.sort.label.dateDesc' },
  checkbox: { asc: 'base.grid.sort.label.checkboxAsc', desc: 'base.grid.sort.label.checkboxDesc' },
  option: { asc: 'base.grid.sort.label.optionAsc', desc: 'base.grid.sort.label.optionDesc' },
  recurrence: {
    asc: 'base.grid.sort.label.recurrenceAsc',
    desc: 'base.grid.sort.label.recurrenceDesc',
  },
};

export interface ColumnMenuTypeSpec {
  /** 菜单最上面一组：这一类型特有的显示与格式入口。 */
  readonly special: (context: ColumnMenuSpecialContext) => readonly GridColumnMenuSpecialNode[];
  /**
   * 排序说法；不能排序的类型写 null。能不能排序仍以共享的查询能力表为准（后端按它校验），
   * 这里只管说法，两者一致由测试守住。
   */
  readonly sort: ColumnSortLabelKind | null;
}

const NO_SPECIAL: ColumnMenuTypeSpec['special'] = () => [];

/** 改列设置的专属项要写列定义，宿主没给列管理能力时不出。 */
function editable(
  build: (context: ColumnMenuSpecialContext) => readonly GridColumnMenuSpecialNode[]
): ColumnMenuTypeSpec['special'] {
  return context => (context.canEditColumn ? build(context) : []);
}

function fileSpecial(context: ColumnMenuSpecialContext): readonly GridColumnMenuSpecialNode[] {
  if (context.pendingFileLinks.count === 0) return [];
  return [
    {
      kind: 'item',
      id: 'file-confirm',
      label: context.pendingFileLinks.confirmLabel,
      command: { kind: 'confirmFileLinks' },
    },
  ];
}

/**
 * 关联列最上面一项“关联到：某表”，点一下打开那张表。它只读不写列定义，没有列管理能力也出。
 * 不限目标的列写“任意表”，目标表已删除写“关联到：目标已删除”，这两种和读表途中都点不了。
 */
function relationSpecial(context: ColumnMenuSpecialContext): readonly GridColumnMenuSpecialNode[] {
  const target = context.relationTarget;
  if (!target) return [];
  const label = relationTargetLabel(target, context.translate);
  return target.kind === 'table'
    ? [
        {
          kind: 'item',
          id: 'relationTarget',
          label,
          command: { kind: 'openRelationTable', table: target.table },
          opensElsewhere: true,
        },
      ]
    : [{ kind: 'note', id: 'relationTarget', label }];
}

/**
 * 每种列类型的列头菜单登记表。用 Record 穷举全部类型：新增列类型时不在这里登记就编译不过，
 * 菜单组件只按表渲染，不再写“如果是某类型”的判断。
 */
export const COLUMN_MENU_TYPES: Readonly<Record<BaseColumnTypeId, ColumnMenuTypeSpec>> = {
  text: { special: editable(textSettings), sort: 'alpha' },
  number: { special: editable(numberSettings), sort: 'number' },
  currency: { special: editable(currencySettings), sort: 'number' },
  percent: { special: editable(percentSettings), sort: 'number' },
  rating: { special: editable(ratingSettings), sort: 'number' },
  date: { special: editable(dateSettings), sort: 'date' },
  datetime: { special: editable(dateTimeSettings), sort: 'date' },
  checkbox: { special: NO_SPECIAL, sort: 'checkbox' },
  url: { special: editable(urlSettings), sort: 'alpha' },
  phone: { special: NO_SPECIAL, sort: 'digits' },
  email: { special: NO_SPECIAL, sort: 'alpha' },
  color: { special: editable(colorSettings), sort: null },
  select: { special: editable(choiceSettings), sort: 'option' },
  multi_select: { special: editable(choiceSettings), sort: null },
  status: { special: editable(choiceSettings), sort: 'option' },
  relation: { special: relationSpecial, sort: null },
  image: { special: NO_SPECIAL, sort: null },
  file: { special: fileSpecial, sort: 'alpha' },
  assignee: { special: NO_SPECIAL, sort: null },
  recurrence: { special: editable(recurrenceSettings), sort: 'recurrence' },
  autonumber: { special: editable(autonumberSettings), sort: 'number' },
  created_time: { special: editable(dateTimeSettings), sort: 'date' },
  modified_time: { special: editable(dateTimeSettings), sort: 'date' },
  modified_by: { special: NO_SPECIAL, sort: null },
};

export function columnMenuSpecialItems(
  context: ColumnMenuSpecialContext
): readonly GridColumnMenuSpecialNode[] {
  return COLUMN_MENU_TYPES[context.column.type].special(context);
}

/** 某一类型排序两项的文字；不能排序的类型返回 null。列头菜单和工具条排序面板都从这里取。 */
export function columnSortLabels(
  type: BaseColumnTypeId,
  translate: GridTranslateFn
): { readonly asc: string; readonly desc: string } | null {
  const kind = COLUMN_MENU_TYPES[type].sort;
  if (kind === null) return null;
  const keys = SORT_LABEL_KEYS[kind];
  return {
    asc: formatColumnMenuMessage(translate, keys.asc),
    desc: formatColumnMenuMessage(translate, keys.desc),
  };
}
