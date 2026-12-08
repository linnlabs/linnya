import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  buildColumnMenuActions,
  createOptionDraftsFromColumn,
  formatInvalidReferenceNotices,
  formatPreviewSampleValue,
  isOptionEditableColumnType,
  normalizeEditableColumnOptions,
} from './gridColumnMenu';

describe('gridColumnMenu pure rules', () => {
  const titleColumn: BaseGridColumn = { id: 'c0', label: '标题', type: 'text', width: 180 };
  const statusColumn: BaseGridColumn = {
    id: 'c1',
    label: '状态',
    type: 'status',
    width: 140,
    options: [
      { id: 'opt_1', name: '待办', category: 'todo', color: 'gray' },
      { id: 'opt_2', name: '完成', category: 'done', color: 'green' },
    ],
  };
  const numberColumn: BaseGridColumn = { id: 'c2', label: '金额', type: 'number', width: 120 };

  it('builds column menu actions by column type, title lock, and available ports', () => {
    expect(isOptionEditableColumnType('select')).toBe(true);
    expect(isOptionEditableColumnType('multi_select')).toBe(true);
    expect(isOptionEditableColumnType('status')).toBe(true);
    expect(isOptionEditableColumnType('text')).toBe(false);

    // 标题列不可隐藏、不可左侧插入；未多列冻结时不显示冻结项。
    expect(
      buildColumnMenuActions({
        column: titleColumn,
        columnIndex: 0,
        isTitleColumn: true,
        visibleColumnCount: 3,
        frozenColumnCount: 1,
        hasColumnOperations: true,
        hasSaveViewColumns: true,
      }).map(item => item.id)
    ).toEqual(['edit', 'insertRight', 'duplicate', 'delete']);

    // 已多列冻结时，冻结区内的标题列也提供“取消冻结”。
    expect(
      buildColumnMenuActions({
        column: titleColumn,
        columnIndex: 0,
        isTitleColumn: true,
        visibleColumnCount: 3,
        frozenColumnCount: 2,
        hasColumnOperations: true,
        hasSaveViewColumns: true,
      }).map(item => item.id)
    ).toEqual(['edit', 'insertRight', 'duplicate', 'unfreeze', 'delete']);

    // 非标题列具备编辑、左右插入、复制、隐藏、冻结到此列与删除。
    expect(
      buildColumnMenuActions({
        column: statusColumn,
        columnIndex: 1,
        isTitleColumn: false,
        visibleColumnCount: 3,
        frozenColumnCount: 1,
        hasColumnOperations: true,
        hasSaveViewColumns: true,
      }).map(item => item.id)
    ).toEqual(['edit', 'insertLeft', 'insertRight', 'duplicate', 'hide', 'freeze', 'delete']);

    // 已冻结到该列时，菜单项切换为“取消冻结”。
    expect(
      buildColumnMenuActions({
        column: statusColumn,
        columnIndex: 1,
        isTitleColumn: false,
        visibleColumnCount: 3,
        frozenColumnCount: 2,
        hasColumnOperations: true,
        hasSaveViewColumns: true,
      }).map(item => item.id)
    ).toEqual(['edit', 'insertLeft', 'insertRight', 'duplicate', 'hide', 'unfreeze', 'delete']);

    // 仅接入 saveViewColumns（无 columnOperations、无冻结回调）时只提供隐藏动作。
    expect(
      buildColumnMenuActions({
        column: numberColumn,
        columnIndex: 1,
        isTitleColumn: false,
        visibleColumnCount: 2,
        hasColumnOperations: false,
        hasSaveViewColumns: true,
        canChangeFreeze: false,
      }).map(item => item.id)
    ).toEqual(['hide']);
  });

  it('normalizes editable column options preserving stable ids and rejecting blank/duplicate names', () => {
    const drafts = createOptionDraftsFromColumn(statusColumn.options);
    expect(drafts).toEqual([
      { key: 'id:opt_1', id: 'opt_1', name: '待办', category: 'todo', color: 'gray' },
      { key: 'id:opt_2', id: 'opt_2', name: '完成', category: 'done', color: 'green' },
    ]);

    const ok = normalizeEditableColumnOptions([
      { key: 'id:opt_1', id: 'opt_1', name: ' 待处理 ', category: '', color: 'blue' },
      { key: 'new:1', name: '已归档', category: 'done', color: '' },
    ]);
    expect(ok).toEqual({
      ok: true,
      options: [
        { id: 'opt_1', name: '待处理', category: null, color: 'blue' },
        { name: '已归档', category: 'done', color: null },
      ],
    });

    const blank = normalizeEditableColumnOptions([
      { key: 'new:1', name: '   ', category: '', color: '' },
    ]);
    expect(blank.ok).toBe(false);

    const duplicate = normalizeEditableColumnOptions([
      { key: 'a', name: 'Alpha', category: '', color: '' },
      { key: 'b', name: 'alpha', category: '', color: '' },
    ]);
    expect(duplicate.ok).toBe(false);
  });

  it('formats invalid view reference notices via shared base.view.invalid.* keys', () => {
    const notices = formatInvalidReferenceNotices([
      { columnId: 'f1', label: '优先级', usage: 'filter' },
      { columnId: 'f2', label: '截止日期', usage: 'sort' },
      { columnId: 'f3', label: '阶段', usage: 'group' },
    ]);
    expect(notices.map(n => n.message)).toEqual([
      '字段「优先级」的筛选已失效，当前结果已跳过此条件。',
      '字段「截止日期」的排序已失效，当前结果已跳过此排序。',
      '字段「阶段」的分组已失效，当前结果已跳过此分组。',
    ]);
    expect(formatPreviewSampleValue(null)).toBe('（空）');
    expect(formatPreviewSampleValue(42)).toBe('42');
  });
});
