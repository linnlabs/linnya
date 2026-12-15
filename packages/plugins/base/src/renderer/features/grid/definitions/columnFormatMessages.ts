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
  'base.grid.format.date.standard': '标准',
  'base.grid.format.date.slash': '斜杠',
  'base.grid.format.date.long': '长格式',
  'base.grid.format.date.us': '美式',
  'base.grid.format.date.eu': '欧式',
  'base.grid.format.date.relative': '相对',
  'base.grid.format.time.24h': '24 小时',
  'base.grid.format.time.12h': '12 小时',
  'base.grid.column.format.choiceDisplayLabel': '显示方式',
  'base.grid.format.choiceDisplay.symbol_text': '图形加文字',
  'base.grid.format.choiceDisplay.tag': '标签',
  'base.grid.format.percent.number': '数字',
  'base.grid.format.percent.bar': '进度条',
  'base.grid.format.rating.star': '星形',
  'base.grid.format.rating.dot': '圆点',
  'base.grid.format.url.full': '完整网址',
  'base.grid.format.url.domain': '仅显示域名',
  'base.grid.format.color.swatch_text': '色块加色值',
  'base.grid.format.color.swatch': '仅显示色块',
  'base.grid.format.recurrence.rule': '规则',
  'base.grid.format.recurrence.next': '下次执行时间',
  'base.grid.column.format.ratingCapWarning':
    '有 {count} 个单元格的评分高于 {max}。修改后这些单元格以数字显示，原分数不变；上限调回后恢复为图标。再次点击“保存”以确认。',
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
  'base.grid.format.date.standard': 'Standard',
  'base.grid.format.date.slash': 'Slashes',
  'base.grid.format.date.long': 'Long',
  'base.grid.format.date.us': 'US',
  'base.grid.format.date.eu': 'European',
  'base.grid.format.date.relative': 'Relative',
  'base.grid.format.time.24h': '24-hour',
  'base.grid.format.time.12h': '12-hour',
  'base.grid.column.format.choiceDisplayLabel': 'Display style',
  'base.grid.format.choiceDisplay.symbol_text': 'Symbol & text',
  'base.grid.format.choiceDisplay.tag': 'Tag',
  'base.grid.format.percent.number': 'Number',
  'base.grid.format.percent.bar': 'Progress bar',
  'base.grid.format.rating.star': 'Stars',
  'base.grid.format.rating.dot': 'Dots',
  'base.grid.format.url.full': 'Full URL',
  'base.grid.format.url.domain': 'Domain only',
  'base.grid.format.color.swatch_text': 'Swatch and value',
  'base.grid.format.color.swatch': 'Swatch only',
  'base.grid.format.recurrence.rule': 'Rule',
  'base.grid.format.recurrence.next': 'Next run',
  'base.grid.column.format.ratingCapWarning':
    '{count} cells are rated above {max}. After the change they show as numbers; the scores are kept and show as icons again if the maximum is raised. Click Save again to confirm.',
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
