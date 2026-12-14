import type { BaseCurrencyCode } from '@plugin/base/shared';
import { interpolateGridMessage, type GridTranslateFn } from './gridMessages';

/**
 * 列显示格式的选项名（币种、日期写法、“显示为”的各档等）。列头菜单、编辑列对话框和新建列表单共用。
 * 单独成表是因为网格主文案表已超过 700 行；在 localization/messages.ts 登记后随宿主语言切换。
 */
export const COLUMN_FORMAT_MESSAGES_ZH = {
  'base.grid.currency.CNY': '人民币',
  'base.grid.currency.USD': '美元',
  'base.grid.currency.EUR': '欧元',
  'base.grid.currency.GBP': '英镑',
  'base.grid.currency.JPY': '日元',
  'base.grid.currency.HKD': '港币',
  'base.grid.currency.TWD': '新台币',
  'base.grid.currency.KRW': '韩元',
  'base.grid.currency.SGD': '新加坡元',
  'base.grid.currency.AUD': '澳元',
  'base.grid.currency.CAD': '加元',
  'base.grid.currency.CHF': '瑞士法郎',
  'base.grid.recurrence.none': '不重复',
  'base.grid.column.format.abbreviateLabel': '大数缩写',
} as const;

export type ColumnFormatMessageKey = keyof typeof COLUMN_FORMAT_MESSAGES_ZH;

export const COLUMN_FORMAT_MESSAGES_EN: Readonly<Record<ColumnFormatMessageKey, string>> = {
  'base.grid.currency.CNY': 'Chinese yuan',
  'base.grid.currency.USD': 'US dollar',
  'base.grid.currency.EUR': 'Euro',
  'base.grid.currency.GBP': 'British pound',
  'base.grid.currency.JPY': 'Japanese yen',
  'base.grid.currency.HKD': 'Hong Kong dollar',
  'base.grid.currency.TWD': 'New Taiwan dollar',
  'base.grid.currency.KRW': 'South Korean won',
  'base.grid.currency.SGD': 'Singapore dollar',
  'base.grid.currency.AUD': 'Australian dollar',
  'base.grid.currency.CAD': 'Canadian dollar',
  'base.grid.currency.CHF': 'Swiss franc',
  'base.grid.recurrence.none': 'Does not repeat',
  'base.grid.column.format.abbreviateLabel': 'Abbreviate large numbers',
};

export function formatColumnFormatMessage(
  translate: GridTranslateFn,
  key: ColumnFormatMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  const fromHost = translate(key);
  const template = fromHost && fromHost !== key ? fromHost : COLUMN_FORMAT_MESSAGES_ZH[key];
  return interpolateGridMessage(template, params);
}

export function currencyName(translate: GridTranslateFn, code: BaseCurrencyCode): string {
  return formatColumnFormatMessage(translate, `base.grid.currency.${code}`);
}
