import { z } from 'zod';
import {
  currencyAgentText,
  formatAutonumber,
  formatCurrency,
  formatPercent,
  isEmailText,
  isRatingValue,
  joinColors,
  normalizePhone,
  parseColorList,
  parseCurrencyText,
  parsePercentText,
  parseRatingText,
  percentAgentText,
  ratingAgentText,
  ratingMaxOf,
} from '../../../../shared/features/displayColumns/displayValues';
import { defineColumnType } from './defineColumnType';
import { foldText } from './scalarColumns';

/**
 * 只换显示的七种列。存储沿用数字或文字，所以排序、筛选、统计和 Core 的改型规则都不变；
 * 这里只交代写入时认什么、给 Agent 看什么文字、CSV 写什么。
 */

const finite = z.number().refine(Number.isFinite);
const emptyText = (text: string) => text === '';
// 字符串按各列认得的写法解析；认不出时原样交给 schema 报错，说明里写清该怎么写。
const fromText = (parseText: (raw: string) => number | undefined) => (raw: unknown) =>
  typeof raw === 'string' ? (parseText(raw) ?? raw) : raw;

const isStringList = (raw: unknown): raw is readonly string[] =>
  Array.isArray(raw) && raw.every(item => typeof item === 'string');

export const displayColumns = {
  currency: defineColumnType('currency', {
    schema: finite,
    expected: '金额数字，例如 1234.5，也支持“¥1,234.50”和“1234.5元”',
    input: fromText(parseCurrencyText),

    text: (value, column) => currencyAgentText(value, column.settings),
    label: (value, column) => formatCurrency(value, column.settings),
    sort: value => value,
  }),
  percent: defineColumnType('percent', {
    schema: finite,
    expected: '小数（0.25 表示 25%）或带百分号的写法，例如「25%」',
    // 命令和导入里不带 % 的数按存储的小数理解；格子里输入 25 得 25% 由界面换算。
    input: fromText(raw => parsePercentText(raw, 'fraction')),

    text: percentAgentText,
    label: (value, column) => formatPercent(value, column.settings),
    sort: value => value,
    csv: percentAgentText,
  }),
  rating: defineColumnType('rating', {
    schema: finite,
    expected: column => `0 到 ${ratingMaxOf(column.settings)} 的整数评分，例如「4」或「4/${ratingMaxOf(column.settings)}」`,
    input: fromText(parseRatingText),
    writeAccepts: (value, column) => isRatingValue(value, column.settings),

    // 改型留下的小数或超出上限的旧值不是评分，按原数字显示。
    text: (value, column) =>
      isRatingValue(value, column.settings) ? ratingAgentText(value, column.settings) : String(value),
    sort: value => value,
  }),
  autonumber: defineColumnType('autonumber', {
    schema: finite,
    expected: '系统分配的编号',
    // 号码在新增行的同一次写入里由 Core 分配；人和 Agent 写进来会撞号或打乱次序。
    systemOnly: column =>
      `${column.label ? `「${column.label}」` : '此列'}是自动编号，由系统在新增记录时分配，不可写入或清空。`,

    text: (value, column) => formatAutonumber(value, column.settings),
    sort: value => value,
    csv: (value, column) => formatAutonumber(value, column.settings),
  }),
  phone: defineColumnType('phone', {
    schema: z.string(),
    writeAccepts: value => value.length <= 200,
    expected: '不超过 200 字的电话号码',
    input: raw => (typeof raw === 'string' ? normalizePhone(raw) : raw),

    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  email: defineColumnType('email', {
    schema: z.string(),
    expected: '有 @ 和带点域名的邮箱，例如「name@example.com」',
    input: raw => (typeof raw === 'string' ? raw.trim() : raw),
    writeAccepts: value => value.length <= 320 && isEmailText(value),

    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  color: defineColumnType('color', {
    schema: z.string(),
    writeAccepts: value => value.length <= 2_000,
    expected: '色值，例如「#1F6FEB」「#abc」「rgb(31,111,235)」，几种颜色用逗号分开；不支持带透明度的色值',
    // 认数组或逗号分开的文字，统一存成「#1F6FEB, #F2C94C」；任何一项认不出就整格不收。
    input: raw => {
      if (typeof raw !== 'string' && !isStringList(raw)) return raw;
      const colors = parseColorList(raw);
      return colors ? joinColors(colors) : null;
    },

    empty: emptyText,
    text: String,
    // 颜色列不排序，与共享查询能力表一致。
    sort: null,
  }),
};
