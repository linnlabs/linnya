import { describe, expect, it } from 'vitest';
import {
  GRID_MESSAGES_EN,
  formatGridMessage,
  isGridMessageKey,
} from '../definitions/gridMessages';
import { formatGridWriteFailure } from './writeFailures';

const english = (key: string) => (isGridMessageKey(key) ? GRID_MESSAGES_EN[key] : key);

describe('formatGridWriteFailure', () => {
  it('localizes unique conflicts from the conflict record title instead of the backend message', () => {
    const conflict = { rowId: 'r1', title: '纸张' };
    expect(
      formatGridWriteFailure(english, {
        code: 'unique_conflict',
        message: '该值已用于“纸张”（记录 ID r1），列“货号”不允许重复。',
        conflict,
      })
    ).toBe(formatGridMessage(english, 'base.grid.edit.uniqueConflict', { title: '纸张' }));
    expect(
      formatGridWriteFailure(english, {
        code: 'unique_conflict',
        message: '该值已用于“未命名记录”（记录 ID r1），列“货号”不允许重复。',
        conflict: { rowId: 'r1', title: null },
      })
    ).toBe(
      formatGridMessage(english, 'base.grid.edit.uniqueConflict', {
        title: formatGridMessage(english, 'base.grid.edit.untitledRecord'),
      })
    );
  });

  it('keeps other failures on the existing localized message path', () => {
    expect(
      formatGridWriteFailure(english, { code: 'version_conflict', message: '此记录已更改，请刷新后重试。' })
    ).toBe('此记录已更改，请刷新后重试。');
  });
});
