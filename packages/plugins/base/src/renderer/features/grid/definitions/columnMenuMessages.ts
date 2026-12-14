import { interpolateGridMessage, type GridTranslateFn } from './gridMessages';

/**
 * 列头菜单（按类型登记的专属项与排序说法）的文案键与中英文默认值。
 * 单独成表是因为网格主文案表已经很长；在 localization/messages.ts 登记后随宿主语言切换。
 */
export const COLUMN_MENU_MESSAGES_ZH = {
  // 排序两项的说法按列类型换，菜单与工具条的排序面板共用。
  'base.grid.sort.label.alphaAsc': 'A → Z',
  'base.grid.sort.label.alphaDesc': 'Z → A',
  'base.grid.sort.label.numberAsc': '1 → 9',
  'base.grid.sort.label.numberDesc': '9 → 1',
  'base.grid.sort.label.digitsAsc': '0 → 9',
  'base.grid.sort.label.digitsDesc': '9 → 0',
  'base.grid.sort.label.dateAsc': '最早 → 最晚',
  'base.grid.sort.label.dateDesc': '最晚 → 最早',
  'base.grid.sort.label.checkboxAsc': '未勾选在前',
  'base.grid.sort.label.checkboxDesc': '已勾选在前',
  'base.grid.sort.label.optionAsc': '按选项顺序',
  'base.grid.sort.label.optionDesc': '按选项倒序',
  'base.grid.sort.label.recurrenceAsc': '下次执行最早在前',
  'base.grid.sort.label.recurrenceDesc': '下次执行最晚在前',
  // 菜单最上面一组：各类型自己的显示与格式入口。
  'base.grid.column.menu.wrapText': '自动换行',
  'base.grid.column.menu.numberFormat': '数字格式',
  'base.grid.column.menu.decimalInteger': '整数',
  'base.grid.column.menu.decimalPlaces': '{count} 位小数',
  'base.grid.column.menu.grouping': '千分位',
  'base.grid.column.menu.moreFormats': '更多格式…',
  'base.grid.column.menu.currency': '币种',
  'base.grid.column.menu.decimals': '小数位',
  'base.grid.column.menu.ratingMax': '上限',
  'base.grid.column.menu.editOptions': '编辑选项…',
  'base.grid.column.menu.numbering': '编号设置…',
} as const;

export type ColumnMenuMessageKey = keyof typeof COLUMN_MENU_MESSAGES_ZH;

export const COLUMN_MENU_MESSAGES_EN: Readonly<Record<ColumnMenuMessageKey, string>> = {
  'base.grid.sort.label.alphaAsc': 'A → Z',
  'base.grid.sort.label.alphaDesc': 'Z → A',
  'base.grid.sort.label.numberAsc': '1 → 9',
  'base.grid.sort.label.numberDesc': '9 → 1',
  'base.grid.sort.label.digitsAsc': '0 → 9',
  'base.grid.sort.label.digitsDesc': '9 → 0',
  'base.grid.sort.label.dateAsc': 'Earliest → Latest',
  'base.grid.sort.label.dateDesc': 'Latest → Earliest',
  'base.grid.sort.label.checkboxAsc': 'Unchecked first',
  'base.grid.sort.label.checkboxDesc': 'Checked first',
  'base.grid.sort.label.optionAsc': 'First → Last',
  'base.grid.sort.label.optionDesc': 'Last → First',
  'base.grid.sort.label.recurrenceAsc': 'Next run: earliest first',
  'base.grid.sort.label.recurrenceDesc': 'Next run: latest first',
  'base.grid.column.menu.wrapText': 'Wrap text',
  'base.grid.column.menu.numberFormat': 'Number format',
  'base.grid.column.menu.decimalInteger': 'Integer',
  'base.grid.column.menu.decimalPlaces': 'Decimals: {count}',
  'base.grid.column.menu.grouping': 'Thousands separator',
  'base.grid.column.menu.moreFormats': 'More formats…',
  'base.grid.column.menu.currency': 'Currency',
  'base.grid.column.menu.decimals': 'Decimal places',
  'base.grid.column.menu.ratingMax': 'Maximum',
  'base.grid.column.menu.editOptions': 'Edit options…',
  'base.grid.column.menu.numbering': 'Numbering…',
};

export function formatColumnMenuMessage(
  translate: GridTranslateFn,
  key: ColumnMenuMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate(key);
  const template = fromHost && fromHost !== key ? fromHost : COLUMN_MENU_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}
