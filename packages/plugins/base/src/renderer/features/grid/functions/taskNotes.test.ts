import { describe, expect, it } from 'vitest';
import { TASK_MESSAGES_EN, type TaskMessageKey } from '../definitions/taskMessages';
import type { BaseGridTaskNoteEntry } from '../definitions/taskTypes';
import { formatTaskNoteAuthor, sortAndSliceTaskNotes } from './taskNotes';

describe('sortAndSliceTaskNotes', () => {
  it('按时间倒序排布退回意见与交付说明，过滤空白并最多保留最近 3 条展开', () => {
    const input: readonly BaseGridTaskNoteEntry[] = [
      { id: 'n1', kind: 'submit', note: '第一版交付', createdAt: 1000 },
      { id: 'n_blank', kind: 'return', note: '   ', createdAt: 9000 },
      { id: 'n4', kind: 'return', note: '最新退回意见', createdAt: 4000 },
      { id: 'n2', kind: 'return', note: '第一次退回', createdAt: 2000 },
      { id: 'n_null', kind: 'submit', note: '无时间戳记录', createdAt: null },
      { id: 'n3', kind: 'submit', note: '修改后再次交付', createdAt: 3000 },
    ];

    const res = sortAndSliceTaskNotes(input);
    expect(res.all.map(item => item.id)).toEqual(['n4', 'n3', 'n2', 'n1', 'n_null']);
    expect(res.recent.map(item => item.id)).toEqual(['n4', 'n3', 'n2']);
    expect(res.older.map(item => item.id)).toEqual(['n1', 'n_null']);
    expect(res.hiddenCount).toBe(2);
  });

  it('空列表或全空白记录返回空集合且隐藏数为 0', () => {
    expect(sortAndSliceTaskNotes(undefined)).toEqual({
      all: [],
      recent: [],
      older: [],
      hiddenCount: 0,
    });
    expect(
      sortAndSliceTaskNotes([{ id: 'n0', kind: 'submit', note: '  \n ', createdAt: 100 }])
    ).toEqual({
      all: [],
      recent: [],
      older: [],
      hiddenCount: 0,
    });
  });
});

describe('formatTaskNoteAuthor', () => {
  const enTranslate = (key: string) =>
    Object.prototype.hasOwnProperty.call(TASK_MESSAGES_EN, key)
      ? TASK_MESSAGES_EN[key as TaskMessageKey]
      : key;

  it('按 authorKind 与 authorLabel 显示用户、具名 Agent 和无名 Agent，并随界面语言切换', () => {
    expect(formatTaskNoteAuthor({ authorKind: 'user', authorLabel: null })).toBe('用户');
    expect(formatTaskNoteAuthor({ authorKind: 'user', authorLabel: null }, enTranslate)).toBe('User');
    expect(formatTaskNoteAuthor({ authorKind: 'agent', authorLabel: '编辑' })).toBe('编辑');
    expect(formatTaskNoteAuthor({ authorKind: 'agent', authorLabel: null })).toBe('Agent');
    expect(formatTaskNoteAuthor({ authorKind: 'agent', authorLabel: '  ' }, enTranslate)).toBe('Agent');
  });

  it('未传 authorKind 时保留显式名称、缺省时不按留言种类猜测身份', () => {
    expect(formatTaskNoteAuthor({ authorLabel: '审核人' })).toBe('审核人');
    expect(formatTaskNoteAuthor({ authorLabel: null })).toBeNull();
    expect(formatTaskNoteAuthor({})).toBeNull();
  });
});
