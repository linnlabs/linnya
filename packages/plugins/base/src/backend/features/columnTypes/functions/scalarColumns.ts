import { isSemanticCalendarDate, semanticInstantMillis } from '@app/schemas';
import { z } from 'zod';
import type { BaseColumnContext } from '../../../../shared/definitions/columnTypes';
import { defineColumnType, type ColumnRule } from './defineColumnType';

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
    : '（此列还没有选项）';
};
const choiceTargets = ['select', 'multi_select', 'status', 'text'] as const;
const choiceRule = {
  storage: 'select',
  schema: z.string(),
  expected: column => `一个现有选项的名称或 ID：${optionNames(column)}`,
  input: optionId,
  targets: choiceTargets,
  empty: emptyText,
  accepts: (id, column) => optionIndex(id, column) >= 0,
  text: optionText,
  sort: optionIndex,
} satisfies ColumnRule<string>;

// Date.parse 会把非法日期进位。先检日历日和带时区的时刻，再用毫秒比较同一瞬间。
const daySchema = z.string().refine(isSemanticCalendarDate);
export const instantSchema = z.string().refine(text => semanticInstantMillis(text) !== null);

export const scalarColumns = {
  text: defineColumnType('text', {
    storage: 'text',
    schema: z.string().max(10_000),
    expected: '不超过 10000 字符的文字',
    targets: ['number', 'date', 'datetime', 'checkbox', 'url', ...choiceTargets],
    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  number: defineColumnType('number', {
    storage: 'number',
    schema: z.number(),
    expected: '有限数字',
    targets: ['checkbox', ...choiceTargets],
    text: String,
    sort: value => value,
  }),
  date: defineColumnType('date', {
    storage: 'date',
    schema: daySchema,
    expected: 'YYYY-MM-DD 日历日',
    targets: ['datetime', ...choiceTargets],
    text: String,
    sort: String,
  }),
  datetime: defineColumnType('datetime', {
    storage: 'datetime',
    schema: instantSchema,
    expected: '带时区、最多精确到毫秒的 ISO 时刻',
    targets: ['date', ...choiceTargets],
    text: String,
    sort: semanticInstantMillis,
  }),
  checkbox: defineColumnType('checkbox', {
    storage: 'checkbox',
    schema: z.boolean(),
    expected: '布尔值',
    targets: ['number', ...choiceTargets],
    text: value => (value ? '是' : '否'),
    sort: Number,
  }),
  url: defineColumnType('url', {
    storage: 'url',
    schema: z.string().refine(text => text === '' || URL.canParse(text)),
    expected: '带协议的完整网址',
    targets: choiceTargets,
    empty: emptyText,
    text: String,
    sort: foldText,
  }),
  select: defineColumnType('select', choiceRule),
  status: defineColumnType('status', choiceRule),
  multi_select: defineColumnType('multi_select', {
    storage: 'multi_select',
    schema: z.array(z.string()),
    expected: column => `不重复的现有选项名称或 ID 列表：${optionNames(column)}`,
    input: (input, column) =>
      Array.isArray(input) ? input.map(item => optionId(item, column)) : input,
    targets: choiceTargets,
    empty: ids => !ids.length,
    accepts: (ids, column) =>
      new Set(ids).size === ids.length && ids.every(id => optionIndex(id, column) >= 0),
    text: (ids, column) => ids.map(id => optionText(id, column)).join('、'),
    sort: null,
  }),
};
