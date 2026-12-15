// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { setupColumnMenuWithHistory } from '../testing/columnMenuHarness';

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

  it('绑成验收门的列不提交列权限：开关为关，未改动时保存直接关闭', async () => {
    const gate: BaseGridColumn = { ...due, type: 'select', agentLock: 'approvalGate' };
    const table = setupColumnMenuWithHistory(gate);
    dispose = table.dispose;
    table.menu.openEditDialog(gate);
    expect(table.menu.activeDialog.value?.agentEditable).toBe(false);
    expect(await table.menu.submitEdit(false)).toBe(true);
    expect(table.harness.applied).toEqual([]);
  });
});
