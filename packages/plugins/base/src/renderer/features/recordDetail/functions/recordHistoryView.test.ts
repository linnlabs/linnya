import { describe, expect, it } from 'vitest';
import type { BaseRowHistory } from '@plugin/base/shared';
import type { BaseGridColumn } from '../../grid';
import { buildRecordHistoryView, isAtomicHistoryColumnType } from './recordHistoryView';

const identityTranslate = (key: string) => key;

describe('recordHistoryView', () => {
  it('marks short scalar column types as atomic and keeps text-like columns breakable regardless of content', () => {
    const columns: readonly BaseGridColumn[] = [
      { id: 'c_currency', label: '预算', type: 'currency', width: 140 },
      { id: 'c_number', label: '数量', type: 'number', width: 120 },
      { id: 'c_date', label: '日期', type: 'date', width: 120 },
      { id: 'c_datetime', label: '时间点', type: 'datetime', width: 160 },
      { id: 'c_percent', label: '进度', type: 'percent', width: 100 },
      { id: 'c_rating', label: '评分', type: 'rating', width: 100 },
      { id: 'c_text_with_money', label: '备注', type: 'text', width: 180 },
      { id: 'c_url', label: '链接', type: 'url', width: 180 },
      { id: 'c_recurrence', label: '周期', type: 'recurrence', width: 180 },
    ];

    const history: BaseRowHistory = {
      projectId: 'p1',
      truncated: false,
      entries: [
        {
          entryId: 1,
          action: 'set_props',
          at: Date.UTC(2026, 11, 22, 10, 0, 0),
          actor: { kind: 'user', name: null, conversationId: null },
          columnIds: columns.map(col => col.id),
          changes: [
            {
              columnId: 'c_currency',
              label: '预算',
              before: 45800.75,
              beforeText: '¥45,800.75',
              afterText: '¥99,888.00',
              restorable: true,
            },
            {
              columnId: 'c_number',
              label: '数量',
              before: 1280.5,
              beforeText: '1,280.50',
              afterText: '2,560.25',
              restorable: true,
            },
            {
              columnId: 'c_date',
              label: '日期',
              before: '2026-12-22',
              beforeText: '2026-12-22',
              afterText: '2026-12-30',
              restorable: true,
            },
            {
              columnId: 'c_datetime',
              label: '时间点',
              before: '2026-12-22T09:30:00+08:00',
              beforeText: '2026-12-22 09:30',
              afterText: '2026-12-23 14:00',
              restorable: true,
            },
            {
              columnId: 'c_percent',
              label: '进度',
              before: 0.72,
              beforeText: '72%',
              afterText: '95%',
              restorable: true,
            },
            {
              columnId: 'c_rating',
              label: '评分',
              before: 4,
              beforeText: '4/5',
              afterText: '5/5',
              restorable: true,
            },
            // 内容像金额，但列类型是 text：仍按列类型判断为可任意折行，不按内容猜
            {
              columnId: 'c_text_with_money',
              label: '备注',
              before: '¥45,800.75',
              beforeText: '¥45,800.75',
              afterText: '¥99,888.00',
              restorable: true,
            },
            {
              columnId: 'c_url',
              label: '链接',
              before: 'https://example.invalid/a',
              beforeText: 'https://example.invalid/a',
              afterText: 'https://example.invalid/very-long-path',
              restorable: true,
            },
            {
              columnId: 'c_recurrence',
              label: '周期',
              before: null,
              beforeText: '',
              afterText: '每天 09:00（下次 2026年12月23日 09:00）',
              restorable: false,
            },
            // 已删除列在表头中查不到类型，安全退回可折行
            {
              columnId: 'c_deleted',
              label: '旧列',
              before: 1,
              beforeText: '1',
              afterText: '2',
              restorable: false,
            },
          ],
        },
      ],
    };

    const views = buildRecordHistoryView(history, columns, () => true, identityTranslate);
    const byId = new Map(views[0]!.changes.map(change => [change.columnId, change]));

    expect(byId.get('c_currency')?.keepValueTogether).toBe(true);
    expect(byId.get('c_number')?.keepValueTogether).toBe(true);
    expect(byId.get('c_date')?.keepValueTogether).toBe(true);
    expect(byId.get('c_datetime')?.keepValueTogether).toBe(true);
    expect(byId.get('c_percent')?.keepValueTogether).toBe(true);
    expect(byId.get('c_rating')?.keepValueTogether).toBe(true);

    expect(byId.get('c_text_with_money')?.keepValueTogether).toBe(false);
    expect(byId.get('c_url')?.keepValueTogether).toBe(false);
    expect(byId.get('c_recurrence')?.keepValueTogether).toBe(false);
    expect(byId.get('c_deleted')?.keepValueTogether).toBe(false);

    // 系统时间与编号列也保持整体换行
    expect(isAtomicHistoryColumnType('autonumber')).toBe(true);
    expect(isAtomicHistoryColumnType('created_time')).toBe(true);
    expect(isAtomicHistoryColumnType('modified_time')).toBe(true);
    expect(isAtomicHistoryColumnType('checkbox')).toBe(true);
    expect(isAtomicHistoryColumnType('color')).toBe(true);
    expect(isAtomicHistoryColumnType('phone')).toBe(true);
    expect(isAtomicHistoryColumnType('relation')).toBe(false);
    expect(isAtomicHistoryColumnType('file')).toBe(false);
    expect(isAtomicHistoryColumnType(undefined)).toBe(false);
  });
});
