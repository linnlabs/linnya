import type { BaseColumnTypeId } from '@plugin/base/shared';
import type { GridColumnMenuSpecialNode } from '../definitions/columnMenuTypes';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';

/** 生成某一列专属菜单项时能用到的信息。 */
export interface ColumnMenuSpecialContext {
  readonly column: BaseGridColumn;
  readonly translate: GridTranslateFn;
  /** 宿主提供了列管理能力（改格式、编辑列）；没有时只剩不写列定义的专属项。 */
  readonly canEditColumn: boolean;
  /** 文件列还等你确认的链接条数，以及确认项的文字（文字随平台不同，由调用方按平台取好）。 */
  readonly pendingFileLinks: { readonly count: number; readonly confirmLabel: string };
}

export interface ColumnMenuTypeSpec {
  /** 菜单最上面一组：这一类型特有的显示与格式入口。 */
  readonly special: (context: ColumnMenuSpecialContext) => readonly GridColumnMenuSpecialNode[];
}

const NO_SPECIAL: ColumnMenuTypeSpec['special'] = () => [];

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
 * 每种列类型的列头菜单登记表。用 Record 穷举全部类型：新增列类型时不在这里登记就编译不过，
 * 菜单组件只按表渲染，不再写“如果是某类型”的判断。
 */
export const COLUMN_MENU_TYPES: Readonly<Record<BaseColumnTypeId, ColumnMenuTypeSpec>> = {
  text: { special: NO_SPECIAL },
  number: { special: NO_SPECIAL },
  currency: { special: NO_SPECIAL },
  percent: { special: NO_SPECIAL },
  rating: { special: NO_SPECIAL },
  date: { special: NO_SPECIAL },
  datetime: { special: NO_SPECIAL },
  checkbox: { special: NO_SPECIAL },
  url: { special: NO_SPECIAL },
  phone: { special: NO_SPECIAL },
  email: { special: NO_SPECIAL },
  color: { special: NO_SPECIAL },
  autonumber: { special: NO_SPECIAL },
  select: { special: NO_SPECIAL },
  multi_select: { special: NO_SPECIAL },
  status: { special: NO_SPECIAL },
  relation: { special: NO_SPECIAL },
  image: { special: NO_SPECIAL },
  file: { special: fileSpecial },
  assignee: { special: NO_SPECIAL },
  recurrence: { special: NO_SPECIAL },
};

export function columnMenuSpecialItems(
  context: ColumnMenuSpecialContext
): readonly GridColumnMenuSpecialNode[] {
  return COLUMN_MENU_TYPES[context.column.type].special(context);
}
