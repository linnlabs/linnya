// @vitest-environment jsdom
import { semanticInstantMillis, type JsonValue } from '@app/schemas';
import {
  BASE_CURRENCY_CODES,
  BASE_DATE_FORMATS,
  BASE_TIME_FORMATS,
  type BaseColumnFormat,
  type BaseColumnTypeId,
} from '@plugin/base/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatCellCopyText } from './gridClipboard';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from './cellEditorRegistrations';
import { resolveCellEditorRegistration } from './cellEditors';
import { formatLocalIsoInstant } from './cellValueParsing';
import { formatGroupHeaderPresentation } from './gridGrouping';
import { formatStatisticCellDisplay } from './gridStatistics';

/**
 * 列显示格式在格子里的效果：显示文字、复制出去的文字能否粘回原值、分组标题与统计是否跟着格式走。
 * 都走网格实际用的登记项，界面语言取 `<html lang>`，“现在”用假时钟固定。
 */

function column(type: BaseColumnTypeId, settings?: BaseColumnFormat): BaseGridColumn {
  return { id: `c_${type}`, label: type, type, width: 120, ...(settings ? { settings } : {}) };
}

function registration(type: BaseColumnTypeId) {
  return resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, type);
}

function display(col: BaseGridColumn, value: JsonValue): string {
  return registration(col.type).formatDisplay(value, { column: col });
}

function copy(col: BaseGridColumn, value: JsonValue): string {
  return formatCellCopyText(registration(col.type), value, { column: col });
}

function paste(col: BaseGridColumn, text: string) {
  const reg = registration(col.type);
  return (reg.parsePaste ?? reg.parseDraft)(text, { column: col });
}

function setLocale(locale: string): void {
  document.documentElement.lang = locale;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 14, 10, 0));
  setLocale('zh-CN');
});
afterEach(() => {
  vi.useRealTimers();
  document.documentElement.lang = '';
});

describe('date formats', () => {
  it('writes one sample day in each of the six formats for both interface languages', () => {
    const expected: Record<string, Record<(typeof BASE_DATE_FORMATS)[number], string>> = {
      'zh-CN': {
        standard: '2026-03-04',
        slash: '2026/03/04',
        long: '2026年3月4日',
        us: '03/04/2026',
        eu: '04/03/2026',
        relative: '2026年3月4日',
      },
      'en-US': {
        standard: '2026-03-04',
        slash: '2026/03/04',
        long: 'Mar 4, 2026',
        us: '03/04/2026',
        eu: '04/03/2026',
        relative: 'Mar 4, 2026',
      },
    };
    for (const [locale, byFormat] of Object.entries(expected)) {
      setLocale(locale);
      for (const format of BASE_DATE_FORMATS) {
        expect(display(column('date', { dateFormat: format }), '2026-03-04'), `${locale} ${format}`).toBe(
          byFormat[format]
        );
      }
    }
  });

  it('keeps the existing YYYY-MM-DD display for columns that never chose a format', () => {
    expect(display(column('date'), '2026-12-14')).toBe('2026-12-14');
    expect(display(column('datetime'), formatLocalIsoInstant(new Date(2026, 11, 14, 14, 30)))).toBe(
      '2026-12-14 14:30'
    );
  });

  it('writes relative days only within seven days and falls back to the long format beyond, across a year end', () => {
    const relative = column('date', { dateFormat: 'relative' });
    const cases: readonly (readonly [Date, string, string, string])[] = [
      // [现在, 格子里的日期, 中文, 英文]
      [new Date(2026, 11, 14, 10), '2026-12-14', '今天', 'Today'],
      [new Date(2026, 11, 14, 23, 59), '2026-12-15', '明天', 'Tomorrow'],
      [new Date(2026, 11, 14, 0, 1), '2026-12-13', '昨天', 'Yesterday'],
      [new Date(2026, 11, 14, 10), '2026-12-21', '7 天后', 'In 7 days'],
      [new Date(2026, 11, 14, 10), '2026-12-07', '7 天前', '7 days ago'],
      [new Date(2026, 11, 14, 10), '2026-12-22', '2026年12月22日', 'Dec 22, 2026'],
      [new Date(2026, 11, 14, 10), '2026-12-06', '2026年12月6日', 'Dec 6, 2026'],
      [new Date(2026, 11, 30, 10), '2027-01-02', '3 天后', 'In 3 days'],
      [new Date(2026, 11, 30, 10), '2027-01-07', '2027年1月7日', 'Jan 7, 2027'],
      [new Date(2027, 0, 2, 10), '2026-12-28', '5 天前', '5 days ago'],
    ];
    for (const [now, day, zh, en] of cases) {
      vi.setSystemTime(now);
      setLocale('zh-CN');
      expect(display(relative, day), `${now.toISOString()} ${day}`).toBe(zh);
      setLocale('en-US');
      expect(display(relative, day), `${now.toISOString()} ${day}`).toBe(en);
    }
  });

  it('takes “today” from the clock at display time, so the same cell reads differently the next day', () => {
    const relative = column('date', { dateFormat: 'relative' });
    expect(display(relative, '2026-12-15')).toBe('明天');
    vi.setSystemTime(new Date(2026, 11, 15, 0, 0, 1));
    expect(display(relative, '2026-12-15')).toBe('今天');
  });

  it('copies every date format as text that pastes back into the same column as the original day', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      setLocale(locale);
      for (const format of BASE_DATE_FORMATS) {
        const col = column('date', { dateFormat: format });
        for (const day of ['2026-03-04', '2026-12-14', '2027-01-31']) {
          const text = copy(col, day);
          expect(paste(col, text), `${locale} ${format} ${text}`).toEqual({ ok: true, value: day });
        }
      }
    }
  });

  it('copies relative dates as the long format instead of words that stop being true tomorrow', () => {
    expect(display(column('date', { dateFormat: 'relative' }), '2026-12-14')).toBe('今天');
    expect(copy(column('date', { dateFormat: 'relative' }), '2026-12-14')).toBe('2026年12月14日');
  });

  it('reads day/month order by the column’s own format and does not guess for other columns', () => {
    expect(paste(column('date', { dateFormat: 'us' }), '03/04/2026')).toEqual({
      ok: true,
      value: '2026-03-04',
    });
    expect(paste(column('date', { dateFormat: 'eu' }), '03/04/2026')).toEqual({
      ok: true,
      value: '2026-04-03',
    });
    expect(paste(column('date', { dateFormat: 'us' }), '14/12/2026')).toMatchObject({ ok: false });
    expect(paste(column('date'), '03/04/2026')).toMatchObject({ ok: false });
  });

  it('round-trips date-time cells through copy and paste for every date and time format', () => {
    const value = formatLocalIsoInstant(new Date(2026, 2, 4, 14, 30));
    const midnight = formatLocalIsoInstant(new Date(2026, 2, 4, 0, 5));
    for (const locale of ['zh-CN', 'en-US']) {
      setLocale(locale);
      for (const dateFormat of BASE_DATE_FORMATS) {
        for (const timeFormat of BASE_TIME_FORMATS) {
          const col = column('datetime', { dateFormat, timeFormat });
          for (const instant of [value, midnight]) {
            const text = copy(col, instant);
            const parsed = paste(col, text);
            expect(parsed.ok, `${locale} ${dateFormat} ${timeFormat} ${text}`).toBe(true);
            expect(
              parsed.ok && typeof parsed.value === 'string' ? semanticInstantMillis(parsed.value) : null
            ).toBe(semanticInstantMillis(instant));
          }
        }
      }
    }
  });

  it('writes the 12-hour clock with the period word for each interface language', () => {
    const col = column('datetime', { timeFormat: '12h', dateFormat: 'long' });
    const afternoon = formatLocalIsoInstant(new Date(2026, 11, 14, 14, 30));
    const justAfterMidnight = formatLocalIsoInstant(new Date(2026, 11, 14, 0, 5));
    expect(display(col, afternoon)).toBe('2026年12月14日 下午 2:30');
    expect(display(col, justAfterMidnight)).toBe('2026年12月14日 上午 12:05');
    setLocale('en-US');
    expect(display(col, afternoon)).toBe('Dec 14, 2026 2:30 PM');
  });

  it('titles day groups and ungrouped date-time groups in the column’s date format', () => {
    const date = column('date', { dateFormat: 'eu' });
    expect(formatGroupHeaderPresentation('2026-12-14', date, undefined, null, 'day').label).toBe('14/12/2026');
    const relative = column('date', { dateFormat: 'relative' });
    expect(formatGroupHeaderPresentation('2026-12-15', relative, undefined, null, 'day').label).toBe('明天');
    const datetime = column('datetime', { dateFormat: 'long', timeFormat: '12h' });
    const instant = formatLocalIsoInstant(new Date(2026, 11, 14, 14, 30));
    expect(formatGroupHeaderPresentation(instant, datetime).label).toBe('2026年12月14日 下午 2:30');
  });
});

describe('number abbreviation', () => {
  const abbreviated = column('number', { abbreviate: true });

  it('abbreviates with 万/亿 in Chinese and K/M/B in English, keeping small numbers as they are', () => {
    expect(display(abbreviated, 1234567.891)).toBe('123.5万');
    expect(display(abbreviated, 123456789)).toBe('1.2亿');
    expect(display(abbreviated, 1234)).toBe('1234');
    setLocale('en-US');
    expect(display(abbreviated, 1234567.891)).toBe('1.2M');
    expect(display(abbreviated, 2_500_000_000)).toBe('2.5B');
    expect(display(abbreviated, 1234)).toBe('1.2K');
  });

  it('copies the full number so pasting it back restores the exact value', () => {
    const text = copy(abbreviated, 1234567.891);
    expect(text).toBe('1234567.891');
    expect(paste(abbreviated, text)).toEqual({ ok: true, value: 1234567.891 });
  });

  it('abbreviates the summary footer the same way as the cells', () => {
    expect(
      formatStatisticCellDisplay({
        stat: 'sum',
        stats: {
          filled: 2,
          unfilled: 0,
          numeric: { sum: 2469135.782, average: 1234567.891, min: 1234567.891, max: 1234567.891 },
        },
        column: abbreviated,
      }).valueText
    ).toBe('246.9万');
  });
});

describe('currency', () => {
  it('shows all twelve currencies with Intl symbols and decimals, and pastes each display back to the value', () => {
    const expected: Record<(typeof BASE_CURRENCY_CODES)[number], string> = {
      CNY: '¥1,234.50',
      USD: '$1,234.50',
      EUR: '€1,234.50',
      GBP: '£1,234.50',
      JPY: 'JP¥1,235',
      HKD: 'HK$1,234.50',
      TWD: 'NT$1,234.50',
      KRW: '₩1,235',
      // Intl 在字母符号后用不换行空格。
      SGD: 'SGD\u00a01,234.50',
      AUD: 'A$1,234.50',
      CAD: 'CA$1,234.50',
      CHF: 'CHF\u00a01,234.50',
    };
    for (const code of BASE_CURRENCY_CODES) {
      const col = column('currency', { currency: code });
      expect(display(col, 1234.5), code).toBe(expected[code]);
      const back = paste(col, display(col, 1234.5));
      // 日元、韩元显示到整数，粘回来是显示出的整数。
      expect(back, code).toEqual({ ok: true, value: code === 'JPY' || code === 'KRW' ? 1235 : 1234.5 });
    }
  });

  it('turns thousands separators off only when the column says so', () => {
    expect(display(column('currency', { currency: 'USD' }), 1234567.5)).toBe('$1,234,567.50');
    expect(display(column('currency', { currency: 'USD', useGrouping: false }), 1234567.5)).toBe(
      '$1234567.50'
    );
    expect(display(column('currency', { currency: 'USD', useGrouping: false }), -12)).toBe('-$12.00');
  });
});

describe('recurrence', () => {
  const nextAt = new Date(2026, 11, 14, 9, 0).getTime();
  const weekly: JsonValue = {
    kind: 'schedule',
    schedule: { kind: 'weekly', weekdays: [1, 3], time: '09:00' },
    nextAt,
  };

  it('shows the schedule rule or the next run in the product’s scheduled-task wording', () => {
    vi.setSystemTime(new Date(2026, 11, 14, 8, 0));
    expect(display(column('recurrence'), weekly)).toBe('每周一、三 09:00');
    expect(display(column('recurrence', { recurrenceDisplay: 'next' }), weekly)).toBe('今天 09:00');
    setLocale('en-US');
    expect(display(column('recurrence'), weekly)).toBe('Every Mon, Wed at 09:00');
    expect(display(column('recurrence', { recurrenceDisplay: 'next' }), weekly)).toBe('Today 09:00');
  });

  it('falls back to the rule when a cell has no next run and says it does not repeat when there is no schedule', () => {
    const finished: JsonValue = {
      kind: 'schedule',
      schedule: { kind: 'daily', time: '09:00' },
      nextAt: null,
    };
    expect(display(column('recurrence', { recurrenceDisplay: 'next' }), finished)).toBe('每天 09:00');
    expect(
      display(column('recurrence'), { kind: 'schedule', schedule: null, nextAt: null })
    ).toBe('不重复');
    expect(display(column('recurrence'), null)).toBe('');
  });
});

describe('number prefix and suffix', () => {
  it('pastes a copied number with the column’s own prefix and suffix back as the original value', () => {
    const col = column('number', { prefix: '约 ', suffix: ' 件', useGrouping: true, decimalPlaces: 2 });
    const text = copy(col, 1234.5);
    expect(text).toBe('约 1,234.50 件');
    expect(paste(col, text)).toEqual({ ok: true, value: 1234.5 });
    // 只认这一列自己的修饰：别的单位不猜，照样报错。
    expect(paste(col, '1,234.50 kg')).toMatchObject({ ok: false });
    expect(paste(column('number'), '约 12 件')).toMatchObject({ ok: false });
  });
});

/**
 * 每种列逐个复制再粘回同一列。写成按类型的完整表，新增列类型时编译就会要求在这里写明它属于哪一种：
 * 能读回原值、粘贴文字不收（结构化值要用编辑器选目标），或者只读。
 * 复制带上宿主给的显示文字（presentation），和网格复制时拿到的一样。
 */
describe('copy then paste back into the same column, for every column type', () => {
  const options = [
    { id: 'o1', name: '草稿' },
    { id: 'o2', name: '定稿' },
  ];
  type Case =
    | {
        readonly kind: 'round_trip';
        readonly col: BaseGridColumn;
        readonly value: JsonValue;
        readonly presentation?: string;
      }
    | { readonly kind: 'paste_refused'; readonly col: BaseGridColumn; readonly value: JsonValue; readonly presentation: string }
    | { readonly kind: 'read_only'; readonly col: BaseGridColumn };
  const cases: Record<BaseColumnTypeId, readonly Case[]> = {
    text: [{ kind: 'round_trip', col: column('text'), value: '00123, “引号”' }],
    number: [
      { kind: 'round_trip', col: column('number'), value: -42.125 },
      {
        kind: 'round_trip',
        col: column('number', { prefix: '¥', suffix: '元', useGrouping: true }),
        value: 1234567.5,
        presentation: '¥1,234,567.5元',
      },
      {
        kind: 'round_trip',
        col: column('number', { suffix: ' kg', abbreviate: true }),
        value: 2_500_000,
        presentation: '2500000 kg',
      },
    ],
    date: [{ kind: 'round_trip', col: column('date', { dateFormat: 'long' }), value: '2026-03-04' }],
    datetime: [
      {
        kind: 'round_trip',
        col: column('datetime', { dateFormat: 'eu', timeFormat: '12h' }),
        value: formatLocalIsoInstant(new Date(2026, 2, 4, 14, 30)),
      },
    ],
    checkbox: [
      { kind: 'round_trip', col: column('checkbox'), value: true },
      { kind: 'round_trip', col: column('checkbox'), value: false },
    ],
    select: [{ kind: 'round_trip', col: { ...column('select'), options }, value: 'o2' }],
    multi_select: [{ kind: 'round_trip', col: { ...column('multi_select'), options }, value: ['o2', 'o1'] }],
    url: [{ kind: 'round_trip', col: column('url'), value: 'https://example.com/a?b=1' }],
    status: [{ kind: 'round_trip', col: { ...column('status'), options }, value: 'o1' }],
    relation: [
      {
        kind: 'paste_refused',
        col: column('relation'),
        value: { kind: 'relation', targets: [{ kind: 'record', id: 'r1' }] },
        presentation: '第一章',
      },
    ],
    image: [
      {
        kind: 'paste_refused',
        col: column('image'),
        value: { kind: 'assets', assetIds: ['a1'], selectedAssetId: 'a1' },
        presentation: 'a1',
      },
    ],
    file: [
      {
        kind: 'round_trip',
        col: column('file'),
        value: {
          kind: 'files',
          locators: [
            'file:///Users/me/%E5%90%88%E5%90%8C/%E6%8A%A5%E4%BB%B7%E5%8D%95.pdf',
            'file:///Users/me/%E5%90%88%E5%90%8C',
          ],
        },
        presentation: '/Users/me/合同/报价单.pdf\n/Users/me/合同',
      },
    ],
    assignee: [
      {
        kind: 'paste_refused',
        col: column('assignee'),
        value: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
        presentation: '我',
      },
    ],
    recurrence: [
      {
        kind: 'paste_refused',
        col: column('recurrence'),
        value: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null },
        presentation: '每天 09:00',
      },
    ],
    currency: [{ kind: 'round_trip', col: column('currency', { currency: 'EUR' }), value: 1234.5 }],
    percent: [
      { kind: 'round_trip', col: column('percent', { decimalPlaces: 1 }), value: 0.125 },
      { kind: 'round_trip', col: column('percent', { percentDisplay: 'bar' }), value: 0.25 },
    ],
    phone: [{ kind: 'round_trip', col: column('phone'), value: '+86 138 0000 0000' }],
    email: [{ kind: 'round_trip', col: column('email'), value: 'a.b@example.com' }],
    rating: [{ kind: 'round_trip', col: column('rating', { ratingMax: 10 }), value: 7 }],
    autonumber: [{ kind: 'read_only', col: column('autonumber', { prefix: 'HT-', digits: 4 }) }],
    color: [
      { kind: 'round_trip', col: column('color'), value: '#1F6FEB, #F2C94C' },
      { kind: 'round_trip', col: column('color', { colorDisplay: 'swatch' }), value: '#1F6FEB' },
    ],
    created_time: [{ kind: 'read_only', col: column('created_time') }],
    modified_time: [{ kind: 'read_only', col: column('modified_time') }],
    modified_by: [{ kind: 'read_only', col: column('modified_by') }],
  };

  for (const locale of ['zh-CN', 'en-US']) {
    it(`reads the original value back or says why it cannot (${locale})`, () => {
      setLocale(locale);
      for (const [type, list] of Object.entries(cases)) {
        for (const item of list) {
          const reg = registration(item.col.type);
          if (item.kind === 'read_only') {
            expect(reg.editable, type).toBe(false);
            continue;
          }
          const text = formatCellCopyText(reg, item.value, {
            column: item.col,
            ...(item.presentation !== undefined ? { presentationText: item.presentation } : {}),
          });
          const back = paste(item.col, text);
          if (item.kind === 'round_trip') expect(back, `${type} ${text}`).toEqual({ ok: true, value: item.value });
          else
            expect(back, `${type} ${text}`).toEqual({
              ok: false,
              message: 'base.grid.validation.structuredPasteUnsupported',
            });
        }
      }
    });
  }
});
