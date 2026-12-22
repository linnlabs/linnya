import { isSemanticCalendarDate, semanticInstantMillis } from '@app/schemas';
import { z } from 'zod';
import type { BaseColumnContext } from '../../../../shared/definitions/columnTypes';
import { defineColumnType, type ColumnRule } from './defineColumnType';
import { formatColumnNumber } from '../../../../shared/features/displayColumns/numberDisplay';
import {
  formatCalendarDayText,
  formatInstantText,
} from '../../../../shared/features/displayColumns/dateDisplay';

/**
 * 详情里的改动记录、被引用摘要按列格式写，和网格看到的同一个样子；给 Agent 的 `text` 仍是存储原值，
 * 方便它拿去比较和写回。这些摘要在后端生成、拿不到界面语言，与“是/否”“N 张图片”一样按中文写：
 * 标准、斜杠、美式、欧式和 24 小时写法与英文界面也逐字相同，只有长格式、相对日期和 12 小时的字样是中文。
 */
const SUMMARY_LOCALE = 'zh-CN';

export const foldText = (text: string) => text.normalize('NFKC').toLowerCase();
const emptyText = (text: string) => text === '';
const optionIndex = (id: string, column: BaseColumnContext) =>
  column.options.findIndex(item => item.id === id);
const optionText = (id: string, column: BaseColumnContext) =>
  column.options[optionIndex(id, column)].label;
// Agent 和人记得的是选项名。写入时先认 ID，再认唯一同名的选项；重名或找不到时原样交给校验报错。
const optionId = (input: unknown, column: BaseColumnContext) => {
  if (typeof input !== 'string' || optionIndex(input, column) >= 0) return input;
  const named = column.options.filter(item => item.label === input);
  return named.length === 1 ? named[0].id : input;
};
// 报错时带上现有选项名，调用方不用再读一次结构才知道能填什么。
const optionNames = (column: BaseColumnContext) => {
  const names = column.options.slice(0, 20).map(item => `「${item.label}」`);
  return names.length
    ? `${names.join('、')}${column.options.length > 20 ? ' 等' : ''}`
    : '（此列尚无选项）';
};
const choiceRule = {
  schema: z.string(),
  expected: column => `一个现有选项的名称或 ID：${optionNames(column)}`,
  input: optionId,

  empty: emptyText,
  accepts: (id, column) => optionIndex(id, column) >= 0,
  text: optionText,
  sort: optionIndex,
} satisfies ColumnRule<string>;

// Date.parse 会把非法日期进位。先检日历日和带时区的时刻，再用毫秒比较同一瞬间。
const daySchema = z.string().refine(isSemanticCalendarDate);
export const instantSchema = z.string().refine(text => semanticInstantMillis(text) !== null);

/** 时刻的读法，日期时间列和系统写的两种时间共用。 */
export const instantRule: ColumnRule<string> = {
  schema: instantSchema,
  expected: '带时区、最多精确到毫秒的 ISO 时刻',

  text: String,
  label: (value, column) => {
    const millis = semanticInstantMillis(value);
    return millis === null ? value : formatInstantText(millis, column.settings, { locale: SUMMARY_LOCALE });
  },
  sort: semanticInstantMillis,
};

export const scalarColumns = {
  text: defineColumnType('text', {
    schema: z.string().max(10_000),
    expected: '不超过 10000 字符的文字',

    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  number: defineColumnType('number', {
    schema: z.number(),
    expected: '有限数字',

    text: String,
    // 大数缩写只在网格里用（要按界面语言写万或 K），摘要写完整数字。
    label: (value, column) => (column.settings ? formatColumnNumber(value, column.settings) : String(value)),
    sort: value => value,
  }),
  date: defineColumnType('date', {
    schema: daySchema,
    expected: 'YYYY-MM-DD 日历日',

    text: String,
    label: (value, column) =>
      formatCalendarDayText(value, column.settings?.dateFormat, { locale: SUMMARY_LOCALE }),
    sort: String,
  }),
  datetime: defineColumnType('datetime', instantRule),
  checkbox: defineColumnType('checkbox', {
    schema: z.boolean(),
    expected: '布尔值',

    text: value => (value ? '是' : '否'),
    sort: Number,
  }),
  url: defineColumnType('url', {
    schema: z.string().refine(text => text === '' || URL.canParse(text)),
    expected: '带协议的完整网址',

    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  select: defineColumnType('select', choiceRule),
  status: defineColumnType('status', choiceRule),
  multi_select: defineColumnType('multi_select', {
    schema: z.array(z.string()),
    expected: column => `不重复的现有选项名称或 ID 列表：${optionNames(column)}`,
    input: (input, column) =>
      Array.isArray(input) ? input.map(item => optionId(item, column)) : input,

    empty: ids => !ids.length,
    accepts: (ids, column) =>
      new Set(ids).size === ids.length && ids.every(id => optionIndex(id, column) >= 0),
    text: (ids, column) => ids.map(id => optionText(id, column)).join('、'),
    sort: null,
  }),
};
