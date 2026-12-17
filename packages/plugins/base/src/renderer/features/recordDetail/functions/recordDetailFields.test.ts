import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../../grid';
import {
  mergeAllDetailColumns,
  resolveBacklinkFieldLabel,
  resolveDetailPositionMessage,
  splitDetailTitleAndFields,
} from './recordDetailFields';

describe('recordDetailFields', () => {
  const visible: readonly BaseGridColumn[] = [
    { id: 'c0', label: '任务标题', type: 'text', width: 180 },
    { id: 'c1', label: '预算', type: 'number', width: 120 },
  ];
  const hidden: readonly BaseGridColumn[] = [
    { id: 'c1', label: '预算（重复）', type: 'number', width: 120 },
    { id: 'c2', label: '内部备注', type: 'text', width: 160 },
    { id: 'c9', label: '关联依据', type: 'relation', width: 200 },
  ];

  it('merges visible and hidden columns without duplicates and splits title from body fields', () => {
    const merged = mergeAllDetailColumns(visible, hidden);
    expect(merged.map(e => [e.column.id, e.hidden])).toEqual([
      ['c0', false],
      ['c1', false],
      ['c2', true],
      ['c9', true],
    ]);

    const { titleEntry, fieldEntries } = splitDetailTitleAndFields(merged, 'c0');
    expect(titleEntry?.column.id).toBe('c0');
    expect(fieldEntries.map(e => e.column.id)).toEqual(['c1', 'c2', 'c9']);
  });

  it('resolves same-table backlink field labels and falls back to raw id for cross-table fields', () => {
    const merged = mergeAllDetailColumns(visible, hidden);
    expect(resolveBacklinkFieldLabel('c9', merged)).toBe('关联依据');
    expect(resolveBacklinkFieldLabel('other_table_field', merged)).toBe('other_table_field');
  });

  it('omits position message while unresolved and reports out-of-view only after resolution', () => {
    expect(
      resolveDetailPositionMessage({ viewName: '表格', index: null, total: 0, resolved: false })
    ).toBeNull();
    expect(
      resolveDetailPositionMessage({ viewName: '表格', index: null, total: 4, resolved: true })
    ).toEqual({ key: 'base.detail.outOfView', params: { view: '表格' } });
    expect(
      resolveDetailPositionMessage({ viewName: undefined, index: null, total: 4, resolved: true })
    ).toEqual({ key: 'base.detail.outOfViewNoView', params: {} });
    expect(
      resolveDetailPositionMessage({ viewName: '表格', index: 1, total: 4, resolved: true })
    ).toEqual({ key: 'base.detail.position', params: { view: '表格', current: 2, total: 4 } });
  });
});
