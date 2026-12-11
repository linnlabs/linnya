// @vitest-environment jsdom
import type { BaseColumnFormat, BaseColumnTypeId } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY } from './cellEditorRegistrations';
import { resolveCellEditorRegistration } from './cellEditors';

const column = (type: BaseColumnTypeId, settings?: BaseColumnFormat): BaseGridColumn => ({
  id: `c_${type}`,
  label: type,
  type,
  width: 120,
  ...(settings ? { settings } : {}),
});
const reg = (type: BaseColumnTypeId) =>
  resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, type);

/**
 * 七种显示列在格子里的写入与显示：人在格子里输入、粘贴的文字要存成和命令行一样的值，
 * 存下的值要按列设置显示；草稿再提交一次不能改变存储值。
 */
describe('display column cells', () => {
  it('stores currency as a plain number and shows it with the column currency', () => {
    const r = reg('currency');
    const usd = column('currency', { currency: 'USD', decimalPlaces: 0 });
    expect(r.parseDraft('¥1,234.50')).toEqual({ ok: true, value: 1234.5 });
    expect(r.parseDraft('-12元')).toEqual({ ok: true, value: -12 });
    expect(r.parseDraft('')).toEqual({ ok: true, value: null });
    expect(r.parseDraft('一千').ok).toBe(false);
    expect(r.formatDisplay(1234.5, { column: column('currency') })).toBe('¥1,234.50');
    expect(r.formatDisplay(-12, { column: column('currency') })).toBe('-¥12.00');
    expect(r.formatDisplay(1234.5, { column: usd })).toBe('$1,235');
    expect(r.parseDraft(r.toDraft(1234.5))).toEqual({ ok: true, value: 1234.5 });
  });

  it('reads typed and pasted plain numbers in a percent cell as percentages', () => {
    const r = reg('percent');
    expect(r.toDraft(0.25)).toBe('25');
    expect(r.parseDraft('25')).toEqual({ ok: true, value: 0.25 });
    expect(r.parseDraft('14.3%')).toEqual({ ok: true, value: 0.143 });
    const paste = r.parsePaste ?? r.parseDraft;
    expect(paste('25')).toEqual({ ok: true, value: 0.25 });
    expect(paste('120%')).toEqual({ ok: true, value: 1.2 });
    expect(r.formatDisplay(1.2, { column: column('percent') })).toBe('120%');
    expect(r.formatDisplay(1 / 3, { column: column('percent') })).toBe('33.33%');
    expect(r.formatDisplay(0.5, { column: column('percent', { decimalPlaces: 1 }) })).toBe('50.0%');
    expect(r.parseDraft(r.toDraft(0.143))).toEqual({ ok: true, value: 0.143 });
  });

  it('accepts ratings within the column maximum and toggles a clicked star off', () => {
    const r = reg('rating');
    const ten = column('rating', { ratingMax: 10 });
    expect(r.parseDraft('4/5', { column: column('rating') })).toEqual({ ok: true, value: 4 });
    expect(r.parseDraft('0', { column: column('rating') })).toEqual({ ok: true, value: 0 });
    expect(r.parseDraft('6', { column: column('rating') }).ok).toBe(false);
    expect(r.parseDraft('8', { column: ten })).toEqual({ ok: true, value: 8 });
    expect(r.parseDraft('3.5', { column: column('rating') }).ok).toBe(false);
    expect(r.formatDisplay(4, { column: column('rating') })).toBe('4/5');
    // 改型留下的非评分旧值原样显示，不冒充评分。
    expect(r.formatDisplay(7.5, { column: column('rating') })).toBe('7.5');

    const star = document.createElement('span');
    star.setAttribute('data-rating-star', '3');
    const icon = document.createElement('i');
    star.append(icon);
    expect(r.resolveClickValue?.(icon, 1)).toBe(3);
    expect(r.resolveClickValue?.(icon, 3)).toBe(null);
    expect(r.resolveClickValue?.(document.createElement('span'), 3)).toBeUndefined();
  });

  it('shows auto numbers with prefix and padding and never opens them for editing', () => {
    const r = reg('autonumber');
    const settings = { prefix: 'HT-', digits: 4 };
    expect(r.editable).toBe(false);
    expect(r.allowDirectType).toBe(false);
    expect(r.formatDisplay(12, { column: column('autonumber', settings) })).toBe('HT-0012');
    expect(r.formatDisplay(123456, { column: column('autonumber', settings) })).toBe('HT-123456');
    // 筛选里写 HT-0012 或 12 都按号码比较。
    expect(r.parseDraft('HT-0012')).toEqual({ ok: true, value: 12 });
    expect(r.parseDraft('12')).toEqual({ ok: true, value: 12 });
  });

  it('keeps phone text, validates emails, and normalises colours to the stored form', () => {
    expect(reg('phone').parseDraft('  +86 138 0000 0000 ')).toEqual({
      ok: true,
      value: '+86 138 0000 0000',
    });
    expect(reg('email').parseDraft(' ann@example.org ')).toEqual({ ok: true, value: 'ann@example.org' });
    expect(reg('email').parseDraft('ann@localhost').ok).toBe(false);

    const color = reg('color');
    expect(color.parseDraft('#abc, rgb(31, 111, 235)')).toEqual({
      ok: true,
      value: '#AABBCC, #1F6FEB',
    });
    expect(color.parseDraft('1f6feb、F2C94C')).toEqual({ ok: true, value: '#1F6FEB, #F2C94C' });
    expect(color.parseDraft('#1F6FEB, 不是颜色').ok).toBe(false);
    expect(color.parseDraft('rgba(0, 0, 0, 0.5)').ok).toBe(false);
    expect(color.parseDraft('#1F6FEB80').ok).toBe(false);
  });
});
