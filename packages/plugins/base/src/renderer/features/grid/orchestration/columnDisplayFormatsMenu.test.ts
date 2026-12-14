// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import type { BaseColumnMutation } from '@plugin/base/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h } from 'vue';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatCardField } from '../functions/cardFieldDisplay';
import { usesRichCellDisplay } from '../functions/cellDisplayMode';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from '../functions/cellEditorRegistrations';
import { resolveCellEditorRegistration } from '../functions/cellEditors';
import { formatLocalIsoInstant } from '../functions/cellValueParsing';
import { setupColumnMenuWithHistory } from '../testing/columnMenuHarness';
import BaseGridCellDisplay from '../ui/BaseGridCellDisplay.vue';

/**
 * 从列头菜单改显示格式的整条路：点菜单项 → 写入的整份设置 → 格子按新设置显示 → 撤回写回原设置 → 格子恢复。
 * 格子按网格行的选法渲染（显示组件或纯文字快路径），用默认登记项。
 */

interface Rendered {
  readonly text: string;
  readonly host: HTMLElement;
}

const unmounts: (() => void)[] = [];

/** 与网格行一样分两条路：要画图形的格子用显示组件，其余走纯文字快路径。 */
function renderCell(column: BaseGridColumn, value: JsonValue): Rendered {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const registration = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, column.type);
  const row = { rowId: 'r1', version: 1, cells: { [column.id]: value } };
  const app = createApp({
    render: () =>
      usesRichCellDisplay(registration, column)
        ? h(BaseGridCellDisplay, { column, registration, value })
        : h('span', { class: 'base-grid__cell-plain' }, formatCardField(row, column, registration, defaultGridMessageTranslate)),
  });
  app.mount(host);
  unmounts.push(() => {
    app.unmount();
    host.remove();
  });
  return { text: host.textContent?.replace(/\s+/gu, ' ').trim() ?? '', host };
}

/** 把一次写入套到列上，得到网格重读布局后看到的列。 */
function applied(column: BaseGridColumn, mutation: BaseColumnMutation | undefined): BaseGridColumn {
  if (mutation?.kind === 'format') return { ...column, settings: mutation.settings };
  if (mutation?.kind === 'display') return { ...column, choiceDisplay: mutation.choiceDisplay };
  throw new Error(`没有写入显示设置：${JSON.stringify(mutation)}`);
}

interface FormatCase {
  readonly name: string;
  readonly column: BaseGridColumn;
  readonly value: JsonValue;
  readonly item: string;
  readonly expectedWrite: Partial<BaseColumnMutation>;
  /** 改之前格子的样子，撤回后应回到这里。 */
  readonly before: (cell: Rendered) => void;
  readonly after: (cell: Rendered) => void;
}

function col(type: BaseGridColumn['type'], extra: Partial<BaseGridColumn> = {}): BaseGridColumn {
  return { id: `c_${type}`, label: type, type, width: 160, tagId: 'tag_1', ...extra };
}

const weeklyValue: JsonValue = {
  kind: 'schedule',
  schedule: { kind: 'weekly', weekdays: [1], time: '09:00' },
  nextAt: new Date(2026, 11, 14, 9, 0).getTime(),
};

const DATE_CASES: readonly FormatCase[] = (
  [
    ['slash', '2026/12/14'],
    ['long', '2026年12月14日'],
    ['us', '12/14/2026'],
    ['eu', '14/12/2026'],
    ['relative', '今天'],
  ] as const
).map(([format, text]) => ({
  name: `date → ${format}`,
  column: col('date'),
  value: '2026-12-14',
  item: `dateFormat-${format}`,
  expectedWrite: { kind: 'format', settings: { dateFormat: format } },
  before: cell => expect(cell.text).toBe('2026-12-14'),
  after: cell => expect(cell.text).toBe(text),
}));

const CASES: readonly FormatCase[] = [
  ...DATE_CASES,
  {
    name: 'date back to standard writes the default as unset',
    column: col('date', { settings: { dateFormat: 'eu' } }),
    value: '2026-12-14',
    item: 'dateFormat-standard',
    expectedWrite: { kind: 'format', settings: {} },
    before: cell => expect(cell.text).toBe('14/12/2026'),
    after: cell => expect(cell.text).toBe('2026-12-14'),
  },
  {
    name: 'datetime → 12-hour clock',
    column: col('datetime'),
    value: formatLocalIsoInstant(new Date(2026, 11, 14, 14, 30)),
    item: 'timeFormat-12h',
    expectedWrite: { kind: 'format', settings: { timeFormat: '12h' } },
    before: cell => expect(cell.text).toBe('2026-12-14 14:30'),
    after: cell => expect(cell.text).toBe('2026-12-14 下午 2:30'),
  },
  {
    name: 'number → abbreviate large numbers',
    column: col('number', { settings: { decimalPlaces: 2 } }),
    value: 1234567.891,
    item: 'abbreviate',
    expectedWrite: { kind: 'format', settings: { decimalPlaces: 2, abbreviate: true } },
    before: cell => expect(cell.text).toBe('1234567.89'),
    after: cell => expect(cell.text).toBe('123.5万'),
  },
  {
    name: 'currency → euro',
    column: col('currency'),
    value: 1234.5,
    item: 'currency-EUR',
    expectedWrite: { kind: 'format', settings: { currency: 'EUR' } },
    before: cell => expect(cell.text).toBe('¥1,234.50'),
    after: cell => expect(cell.text).toBe('€1,234.50'),
  },
  {
    name: 'currency → thousands separator off',
    column: col('currency', { settings: { currency: 'USD' } }),
    value: 1234567.5,
    item: 'grouping',
    expectedWrite: { kind: 'format', settings: { currency: 'USD', useGrouping: false } },
    before: cell => expect(cell.text).toBe('$1,234,567.50'),
    after: cell => expect(cell.text).toBe('$1234567.50'),
  },
  {
    name: 'percent → progress bar, full past 100%',
    column: col('percent'),
    value: 1.25,
    item: 'percentDisplay-bar',
    expectedWrite: { kind: 'format', settings: { percentDisplay: 'bar' } },
    before: cell => {
      expect(cell.text).toBe('125%');
      expect(cell.host.querySelector('[data-percent-display="bar"]')).toBeNull();
    },
    after: cell => {
      expect(cell.text).toBe('125%');
      const fill = cell.host.querySelector<HTMLElement>('.base-grid__percent-fill');
      expect(fill?.style.width).toBe('100%');
    },
  },
  {
    name: 'rating → dots',
    column: col('rating'),
    value: 3,
    item: 'ratingIcon-dot',
    expectedWrite: { kind: 'format', settings: { ratingIcon: 'dot' } },
    before: cell => expect(cell.host.querySelectorAll('svg[data-icon="star"]')).toHaveLength(5),
    after: cell => {
      expect(cell.host.querySelectorAll('svg[data-icon="ellipse"]')).toHaveLength(5);
      expect(cell.host.querySelectorAll('.base-grid__rating-star--filled')).toHaveLength(3);
    },
  },
  {
    name: 'url → domain only',
    column: col('url'),
    value: 'https://linnya.com/docs/base?tab=1',
    item: 'urlDisplay-domain',
    expectedWrite: { kind: 'format', settings: { urlDisplay: 'domain' } },
    before: cell => expect(cell.text).toBe('https://linnya.com/docs/base?tab=1'),
    after: cell => {
      expect(cell.text).toBe('linnya.com');
      // 点开仍去完整网址。
      expect(cell.host.querySelector('a')?.getAttribute('href')).toBe('https://linnya.com/docs/base?tab=1');
    },
  },
  {
    name: 'color → swatch only',
    column: col('color'),
    value: '#3366CC',
    item: 'colorDisplay-swatch',
    expectedWrite: { kind: 'format', settings: { colorDisplay: 'swatch' } },
    before: cell => expect(cell.text).toBe('#3366CC'),
    after: cell => {
      expect(cell.text).toBe('');
      expect(cell.host.querySelector('.base-grid__color-swatch')?.getAttribute('title')).toBe('#3366CC');
    },
  },
  {
    name: 'recurrence → next run',
    column: col('recurrence'),
    value: weeklyValue,
    item: 'recurrenceDisplay-next',
    expectedWrite: { kind: 'format', settings: { recurrenceDisplay: 'next' } },
    before: cell => expect(cell.text).toBe('每周一 09:00'),
    after: cell => expect(cell.text).toBe('今天 09:00'),
  },
  {
    name: 'multi-select → symbol and text',
    column: col('multi_select', {
      options: [
        { id: 'a', name: '前端', color: 'blue' },
        { id: 'b', name: '后端', color: 'green' },
      ],
    }),
    value: ['a', 'b'],
    item: 'display-symbol_text',
    expectedWrite: { kind: 'display', choiceDisplay: 'symbol_text' },
    before: cell => expect(cell.host.querySelector('[data-choice-display="symbol_text"]')).toBeNull(),
    after: cell => {
      expect(cell.host.querySelectorAll('.base-grid__choice-dot')).toHaveLength(2);
      expect(
        [...cell.host.querySelectorAll('.base-grid__status-label')].map(label => label.textContent)
      ).toEqual(['前端', '后端']);
    },
  },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 14, 8, 0));
  document.documentElement.lang = 'zh-CN';
});
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()?.();
  vi.useRealTimers();
  document.documentElement.lang = '';
});

describe('display formats changed from the column menu', () => {
  it.each(CASES)('$name: writes, shows, and undoes back', async testCase => {
    const t = setupColumnMenuWithHistory(testCase.column);
    try {
      testCase.before(renderCell(testCase.column, testCase.value));

      await t.menu.triggerSettingCommand(t.commandOf(testCase.item));
      expect(t.harness.applied).toHaveLength(1);
      expect(t.harness.applied[0]).toMatchObject(testCase.expectedWrite);
      if (testCase.expectedWrite.kind === 'format') {
        expect(t.harness.applied[0]).toHaveProperty('settings', testCase.expectedWrite.settings);
      }
      testCase.after(renderCell(applied(testCase.column, t.harness.applied[0]), testCase.value));

      await t.history.undo();
      expect(t.harness.applied).toHaveLength(2);
      const restored = applied(testCase.column, t.harness.applied[1]);
      if (t.harness.applied[1].kind === 'format') {
        expect(t.harness.applied[1].settings).toEqual(testCase.column.settings ?? {});
      }
      testCase.before(renderCell(restored, testCase.value));
    } finally {
      t.dispose();
    }
  });
});
