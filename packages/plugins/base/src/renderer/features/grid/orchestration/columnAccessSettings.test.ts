// @vitest-environment jsdom
import type { BaseColumnOperations } from '@plugin/base/shared';
import { computed, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { createColumnOpsHarness, setupColumnMenuWithHistory } from '../testing/columnMenuHarness';
import { useGridColumnMenu } from './useGridColumnMenu';

const due: BaseGridColumn = { id: 'c_due', label: '截止日期', type: 'date', width: 140, tagId: 'tag_1' };

describe('编辑列对话框里的列权限', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => dispose?.());

  it('关掉“允许 Agent 编辑”后保存，只提交一次列权限，不留撤销步骤', async () => {
    const table = setupColumnMenuWithHistory(due);
    dispose = table.dispose;
    table.menu.openEditDialog(due);
    expect(table.menu.activeDialog.value?.agentEditable).toBe(true);

    table.menu.updateEditDraft({ agentEditable: false });
    expect(await table.menu.submitEdit(false)).toBe(true);

    expect(table.harness.applied).toEqual([
      {
        kind: 'agentAccess',
        containerId: 'base_menu',
        columnId: 'c_due',
        tagId: 'tag_1',
        agentEditable: false,
        expectedLayoutRevision: 3,
      },
    ]);
    // 开关本身就是撤回方式，表格撤销历史里没有这一步。
    expect(table.history.toolbarState.value.canUndo).toBe(false);
  });

  it('已关闭的列打开时开关为关；再打开并和改名一起保存，按先改名后权限的顺序提交', async () => {
    const locked: BaseGridColumn = { ...due, agentLock: 'setting' };
    const table = setupColumnMenuWithHistory(locked);
    dispose = table.dispose;
    table.menu.openEditDialog(locked);
    expect(table.menu.activeDialog.value?.agentEditable).toBe(false);

    table.menu.updateEditDraft({ draftName: '交付日期', agentEditable: true });
    expect(await table.menu.submitEdit(false)).toBe(true);
    expect(table.harness.applied.map(req => req.kind)).toEqual(['rename', 'agentAccess']);
    expect(table.harness.applied[1]).toMatchObject({ agentEditable: true, expectedLayoutRevision: 4 });
  });

  it('验收列不提交列权限：开关为关，未改动时保存直接关闭', async () => {
    const gate: BaseGridColumn = { ...due, type: 'select', agentLock: 'acceptance' };
    const table = setupColumnMenuWithHistory(gate);
    dispose = table.dispose;
    table.menu.openEditDialog(gate);
    expect(table.menu.activeDialog.value?.agentEditable).toBe(false);
    expect(await table.menu.submitEdit(false)).toBe(true);
    expect(table.harness.applied).toEqual([]);
  });
});

describe('编辑列对话框里的“不允许重复”', () => {
  const code: BaseGridColumn = { id: 'c_code', label: '货号', type: 'text', width: 140, tagId: 'tag_1' };

  function setup(apply?: BaseColumnOperations['apply']) {
    const focusCell = vi.fn(async () => 'focused');
    // r4 已不在表里：读不到的行不在结果里，对话框改称“未命名记录”。
    const readRowTitles = vi.fn(async (rowIds: readonly string[]) =>
      new Map(rowIds.filter(id => id !== 'r4').map(id => [id, id === 'r5' ? null : `记录 ${id}`] as const))
    );
    const harness = createColumnOpsHarness(apply ? { apply } : undefined);
    const menu = useGridColumnMenu({
      source: ref(harness.source),
      containerId: ref('base_1'),
      resolvedColumns: computed(() => [code]),
      hiddenColumns: computed(() => []),
      getLayoutTarget: () => ({ viewId: 'v1', expectedLayoutRevision: 3 }),
      updateLayoutRevision: () => undefined,
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: () => undefined,
      countTableRows: async () => 0,
      focusCell,
      readRowTitles,
    });
    return { menu, harness, focusCell, readRowTitles };
  }

  it('已有重复时开启失败：留在对话框，说明重复数并列出重复的值，点定位后关对话框选中那一格', async () => {
    const { menu, focusCell, readRowTitles } = setup(async () => ({
      ok: false,
      code: 'duplicate_values',
      message: '已有重复',
      duplicates: {
        fieldId: 'c_code',
        count: 2,
        samples: [
          { value: 'A01', rowId: 'r2', conflictId: 'r1' },
          { value: 'B07', rowId: 'r5', conflictId: 'r4' },
        ],
      },
    }));
    menu.openEditDialog(code);
    menu.updateEditDraft({ unique: true });
    expect(await menu.submitEdit(false)).toBe(false);

    const dialog = menu.activeDialog.value;
    expect(dialog?.error).toBe('此列已有 2 条重复记录，去重后才能开启。');
    expect(dialog?.uniqueDuplicates?.samples.map(sample => sample.value)).toEqual(['A01', 'B07']);
    // 样本只带行 ID，失败后按整张表补读两侧记录的标题。
    expect(readRowTitles).toHaveBeenCalledWith(['r2', 'r1', 'r5', 'r4']);
    await vi.waitFor(() => expect(menu.activeDialog.value?.uniqueDuplicateTitles).not.toBeNull());
    const titles = menu.activeDialog.value?.uniqueDuplicateTitles;
    expect([titles?.get('r2'), titles?.get('r5'), titles?.has('r4')]).toEqual(['记录 r2', null, false]);

    // 关掉开关就不再显示上一次的重复列表。
    menu.updateEditDraft({ unique: false });
    expect(menu.activeDialog.value?.uniqueDuplicates).toBeNull();
    expect(menu.activeDialog.value?.uniqueDuplicateTitles).toBeNull();
    menu.updateEditDraft({ unique: true });
    await menu.submitEdit(false);

    await menu.locateDuplicateRow('r5');
    expect(menu.activeDialog.value).toBeNull();
    expect(focusCell).toHaveBeenCalledWith('r5', 'c_code');
  });

  it('keeps the dialog and explains when the duplicate record is outside the current view', async () => {
    const focusCell = vi.fn(async () => 'unavailable');
    const harness = createColumnOpsHarness({ apply: async () => ({
      ok: false,
      code: 'duplicate_values',
      message: '已有重复',
      duplicates: {
        fieldId: 'c_code',
        count: 1,
        samples: [{ value: 'A01', rowId: 'r2', conflictId: 'r1' }],
      },
    }) });
    const menu = useGridColumnMenu({
      source: ref(harness.source),
      containerId: ref('base_1'),
      resolvedColumns: computed(() => [code]),
      hiddenColumns: computed(() => []),
      getLayoutTarget: () => ({ viewId: 'v1', expectedLayoutRevision: 3 }),
      updateLayoutRevision: () => undefined,
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: () => undefined,
      countTableRows: async () => 0,
      focusCell,
    });
    menu.openEditDialog(code);
    menu.updateEditDraft({ unique: true });
    expect(await menu.submitEdit(false)).toBe(false);
    await menu.locateDuplicateRow('r2');
    expect(focusCell).toHaveBeenCalledWith('r2', 'c_code');
    expect(menu.activeDialog.value?.kind).toBe('edit');
    expect(menu.activeDialog.value?.error).toBe(
      '该记录不在当前视图中。请清除筛选后再定位。'
    );
    expect(menu.activeDialog.value?.uniqueDuplicates?.samples).toHaveLength(1);
    menu.closeDialog();
  });

  it('不支持的类型不提交唯一设置；支持的类型关掉时提交 unique: false', async () => {
    const { menu, harness } = setup();
    const rating: BaseGridColumn = { ...code, id: 'c_rate', type: 'rating' };
    menu.openEditDialog(rating);
    menu.updateEditDraft({ unique: true });
    expect(await menu.submitEdit(false)).toBe(true);
    expect(harness.applied).toEqual([]);

    menu.openEditDialog({ ...code, unique: true });
    expect(menu.activeDialog.value?.unique).toBe(true);
    menu.updateEditDraft({ unique: false });
    expect(await menu.submitEdit(false)).toBe(true);
    expect(harness.applied).toEqual([
      {
        kind: 'unique',
        containerId: 'base_1',
        columnId: 'c_code',
        tagId: 'tag_1',
        unique: false,
        expectedLayoutRevision: 3,
      },
    ]);
  });
});
