import { describe, expect, it } from 'vitest';
import type { BaseColumnOption } from '@plugin/base/shared';
import {
  buildRelationJsonValue,
  buildScheduleValueFromRecurrenceDraft,
  extractRecurrenceDraft,
  isSafeClickableUrl,
  parseCheckboxCellInput,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseMultiSelectCellInput,
  parseNumberCellInput,
  parseSelectCellInput,
  parseStructuredPasteInput,
  parseUrlCellInput,
  removeAssetFromValue,
  selectAssetInValue,
  splitRelationPresentationItems,
} from './cellValueParsing';

describe('cellValueParsing (backed by @app/schemas)', () => {
  const options: readonly BaseColumnOption[] = [
    { id: 'opt_todo', name: '待办', category: 'todo', color: 'gray' },
    { id: 'opt_doing', name: '进行中', category: 'doing', color: 'blue' },
    { id: 'opt_done', name: '已完成', category: 'done', color: 'green' },
  ];

  it('parses numbers via parseSemanticNumber including thousand separators and rejecting precision loss', () => {
    expect(parseNumberCellInput('')).toEqual({ ok: true, value: null });
    expect(parseNumberCellInput('1,234.5')).toEqual({ ok: true, value: 1234.5 });
    expect(parseNumberCellInput('-42')).toEqual({ ok: true, value: -42 });
    expect(parseNumberCellInput('面议').ok).toBe(false);
    expect(parseNumberCellInput('9007199254740993').ok).toBe(false);
  });

  it('parses calendar dates and rejects invalid calendar dates like Feb 30', () => {
    expect(parseDateCellInput('')).toEqual({ ok: true, value: null });
    expect(parseDateCellInput('2026-12-10')).toEqual({ ok: true, value: '2026-12-10' });
    expect(parseDateCellInput('2026/3/5')).toEqual({ ok: true, value: '2026-03-05' });
    expect(parseDateCellInput('2026年12月7日')).toEqual({ ok: true, value: '2026-12-07' });
    expect(parseDateCellInput('2026-12-10T09:30:00+08:00')).toEqual({
      ok: true,
      value: '2026-12-10',
    });
    expect(parseDateCellInput('2026-02-30').ok).toBe(false);
    expect(parseDateCellInput('下周五').ok).toBe(false);
  });

  it('parses datetimes preserving timezone offsets and attaching local offset for local inputs', () => {
    expect(parseDateTimeCellInput('')).toEqual({ ok: true, value: null });
    expect(parseDateTimeCellInput('2026-12-10T09:30:00+08:00')).toEqual({
      ok: true,
      value: '2026-12-10T09:30:00+08:00',
    });
    const local = parseDateTimeCellInput('2026-12-10 14:45');
    expect(local.ok).toBe(true);
    if (local.ok && typeof local.value === 'string') {
      expect(local.value).toMatch(/^2026-12-10T14:45:00[+-]\d{2}:\d{2}$/);
    }
    expect(parseDateTimeCellInput('2026-02-30 12:00').ok).toBe(false);
  });

  it('parses checkboxes, urls, select, and multi_select option names', () => {
    expect(parseCheckboxCellInput('是')).toEqual({ ok: true, value: true });
    expect(parseCheckboxCellInput('false')).toEqual({ ok: true, value: false });
    expect(parseCheckboxCellInput('✓')).toEqual({ ok: true, value: true });
    expect(parseCheckboxCellInput('maybe').ok).toBe(false);

    expect(parseUrlCellInput('https://linnya.dev/docs')).toEqual({
      ok: true,
      value: 'https://linnya.dev/docs',
    });
    expect(parseUrlCellInput('not-a-url').ok).toBe(false);
    expect(isSafeClickableUrl('https://linnya.dev')).toBe(true);
    expect(isSafeClickableUrl('javascript:alert(1)')).toBe(false);

    expect(parseSelectCellInput('进行中', options)).toEqual({ ok: true, value: 'opt_doing' });
    expect(parseSelectCellInput('不存在', options).ok).toBe(false);

    expect(parseMultiSelectCellInput('待办、已完成, 待办', options)).toEqual({
      ok: true,
      value: ['opt_todo', 'opt_done'],
    });
    expect(parseMultiSelectCellInput('待办, 未知项', options).ok).toBe(false);
  });

  it('handles structured paste rejection, relation trash labels, image removal, and schedule drafts', () => {
    expect(parseStructuredPasteInput('')).toEqual({ ok: true, value: null });
    expect(parseStructuredPasteInput('任意文本').ok).toBe(false);

    expect(
      splitRelationPresentationItems('人物A、剧本B（已移入回收站）', [])
    ).toEqual([
      { label: '人物A', inTrash: false },
      { label: '剧本B（已移入回收站）', inTrash: true },
    ]);
    expect(buildRelationJsonValue([])).toBeNull();

    const assets = { kind: 'assets' as const, assetIds: ['a1', 'a2'], selectedAssetId: 'a1' };
    expect(selectAssetInValue(assets, 'a2')).toEqual({
      kind: 'assets',
      assetIds: ['a1', 'a2'],
      selectedAssetId: 'a2',
    });
    expect(removeAssetFromValue(assets, 'a1')).toEqual({
      kind: 'assets',
      assetIds: ['a2'],
      selectedAssetId: 'a2',
    });
    expect(removeAssetFromValue({ kind: 'assets', assetIds: ['a1'], selectedAssetId: 'a1' }, 'a1')).toBeNull();

    const fixedNow = new Date(2026, 11, 7, 10, 0, 0);
    const weekly = buildScheduleValueFromRecurrenceDraft({
      kind: 'weekly',
      date: '2026-12-08',
      time: '09:30',
      everyHours: 1,
      minute: 0,
      weekdays: [5, 1, 3, 1],
      monthDay: 1,
      expression: '0 9 * * 1-5',
    });
    expect(weekly).toEqual({
      kind: 'schedule',
      schedule: { kind: 'weekly', weekdays: [1, 3, 5], time: '09:30' },
      nextAt: null,
    });
    expect(extractRecurrenceDraft(weekly, fixedNow)).toMatchObject({
      kind: 'weekly',
      time: '09:30',
      weekdays: [1, 3, 5],
    });

    const hourly = buildScheduleValueFromRecurrenceDraft({
      kind: 'hourly',
      date: '2026-12-08',
      time: '09:00',
      everyHours: 4,
      minute: 15,
      weekdays: [1],
      monthDay: 1,
      expression: '0 9 * * 1-5',
    });
    expect(hourly).toEqual({
      kind: 'schedule',
      schedule: { kind: 'hourly', every_hours: 4, minute: 15 },
      nextAt: null,
    });
    expect(extractRecurrenceDraft(hourly, fixedNow)).toMatchObject({
      kind: 'hourly',
      everyHours: 4,
      minute: 15,
    });

    const once = buildScheduleValueFromRecurrenceDraft({
      kind: 'once',
      date: '2026-12-20',
      time: '14:00',
      everyHours: 1,
      minute: 0,
      weekdays: [1],
      monthDay: 1,
      expression: '0 9 * * 1-5',
    });
    expect(once).toEqual({
      kind: 'schedule',
      schedule: { kind: 'once', date: '2026-12-20', time: '14:00' },
      nextAt: null,
    });
    expect(extractRecurrenceDraft(once, fixedNow)).toMatchObject({
      kind: 'once',
      date: '2026-12-20',
      time: '14:00',
    });

    const cron = buildScheduleValueFromRecurrenceDraft({
      kind: 'cron',
      date: '2026-12-08',
      time: '09:00',
      everyHours: 1,
      minute: 0,
      weekdays: [1],
      monthDay: 1,
      expression: '15 8 */2 * *',
    });
    expect(cron).toEqual({
      kind: 'schedule',
      schedule: { kind: 'cron', expression: '15 8 */2 * *' },
      nextAt: null,
    });
    expect(extractRecurrenceDraft(cron, fixedNow)).toMatchObject({
      kind: 'cron',
      expression: '15 8 */2 * *',
    });
  });
});
