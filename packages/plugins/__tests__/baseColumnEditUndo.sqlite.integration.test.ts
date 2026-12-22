// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { expect, it, onTestFinished as finish } from 'vitest';
import { z } from 'zod';
import { gridMenu, gridWorkspace } from './fixtures/baseGridMenu';

const newRow = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) });

/** 真实后端上的报价表：已有“选题状态”，再改成“专题状态”会触发相似列名确认。 */
async function quotes() {
  const p = await gridWorkspace();
  await p.add({ type: 'text', name: '标题' });
  await p.add({ type: 'text', name: '选题状态' });
  await p.add({ type: 'number', name: '金额', settings: { decimalPlaces: 2, useGrouping: true } });
  await p.add({ type: 'text', name: '阶段' });
  const rowId = newRow.parse(
    await p.command(['write', 'add', p.table, '--file', p.locator], { 标题: '样品', 金额: 1234.5, 阶段: '草稿' })
  ).receipts[0].id;
  const grid = gridMenu(p);
  const amountId = grid.column('金额').id;
  const stageId = grid.column('阶段').id;
  const find = (id: string) => {
    const column = p.layout().columns.find(c => c.columnId === id);
    assert(column);
    return column;
  };
  return {
    ...grid,
    amount: () => {
      const { label, type, settings } = find(amountId);
      return { label, type, settings };
    },
    stage: () => find(stageId),
    read: () => p.command(['read', 'row', p.table, rowId]),
    dialog: () => {
      const current = grid.menu.activeDialog.value;
      assert(current);
      return current;
    },
    dispose: () => {
      grid.dispose();
      p.close();
    },
  };
}

const original = { label: '金额', type: 'number', settings: { decimalPlaces: 2, useGrouping: true } };

it.each([
  { name: '新金额', similar: false },
  { name: '专题状态', similar: true },
])('undoes the rename to $name and then the type change, one step each', async ({ name, similar }) => {
  const t = await quotes();
  finish(t.dispose);
  const before = await t.read();
  t.menu.openEditDialog(t.column('金额'));
  await t.menu.selectChangeTypeTarget('currency');
  t.menu.updateEditDraft({ draftName: name });
  expect(await t.menu.submitEdit()).toBe(!similar);
  if (similar) {
    expect(t.dialog()).toMatchObject({ allowSimilarPrompt: true, draftName: name, targetKind: 'currency' });
    expect(await t.menu.submitEdit(true)).toBe(true);
  }
  expect(t.amount()).toEqual({ label: name, type: 'currency', settings: undefined });

  await t.history.undo();
  expect(t.amount()).toEqual({ label: '金额', type: 'currency', settings: undefined });
  await t.history.undo();
  expect(t.amount()).toEqual(original);
  expect(t.history.toolbarState.value.canUndo).toBe(false);
  expect(await t.read()).toEqual(before);
});

it('leaves only the type change to undo when the user gives up on the similar name', async ({ onTestFinished }) => {
  const t = await quotes();
  onTestFinished(t.dispose);
  t.menu.openEditDialog(t.column('金额'));
  await t.menu.selectChangeTypeTarget('currency');
  t.menu.updateEditDraft({ draftName: '专题状态' });
  expect(await t.menu.submitEdit()).toBe(false);
  t.menu.closeDialog();
  expect(t.amount()).toMatchObject({ label: '金额', type: 'currency' });

  await t.history.undo();
  expect(t.amount()).toEqual(original);
  expect(t.history.toolbarState.value.canUndo).toBe(false);
});

it('brings the original format back into the dialog when the type is switched back before confirming the name', async ({
  onTestFinished,
}) => {
  const t = await quotes();
  onTestFinished(t.dispose);
  t.menu.openEditDialog(t.column('金额'));
  await t.menu.selectChangeTypeTarget('currency');
  t.menu.updateEditDraft({ draftName: '专题状态' });
  expect(await t.menu.submitEdit()).toBe(false);
  await t.menu.selectChangeTypeTarget('number');
  t.menu.updateEditDraft({ draftName: '专题状态' });
  expect(await t.menu.submitEdit()).toBe(false);
  expect(t.dialog()).toMatchObject({ targetKind: 'number', decimalPlaces: 2, useGrouping: true });
  expect(await t.menu.submitEdit(true)).toBe(true);
  expect(t.amount()).toEqual({ ...original, label: '专题状态' });

  await t.history.undo();
  expect(t.amount()).toEqual(original);
  await t.history.undo();
  expect(t.amount().type).toBe('currency');
  await t.history.undo();
  expect(t.amount()).toEqual(original);
  expect(t.history.toolbarState.value.canUndo).toBe(false);
});

it('shows the options created by a text to select change so that adding one keeps the rest', async ({ onTestFinished }) => {
  const t = await quotes();
  onTestFinished(t.dispose);
  t.menu.openEditDialog(t.column('阶段'));
  await t.menu.selectChangeTypeTarget('select');
  t.menu.updateEditDraft({ draftName: '专题状态' });
  expect(await t.menu.submitEdit()).toBe(false);
  expect(t.dialog().drafts.map(d => d.name)).toEqual(['草稿']);
  t.menu.addOptionDraft();
  const added = t.dialog().drafts.at(-1);
  assert(added);
  t.menu.updateOptionDraft(added.key, { name: '定稿' });
  expect(await t.menu.submitEdit(true)).toBe(true);
  expect(t.stage().options?.map(o => o.name)).toEqual(['草稿', '定稿']);
  expect(JSON.stringify(await t.read())).toContain('草稿');

  // 选项、改名、改型各一步，依次撤回到文字列。
  await t.history.undo();
  expect(t.stage().options?.map(o => o.name)).toEqual(['草稿']);
  await t.history.undo();
  expect(t.stage().label).toBe('阶段');
  await t.history.undo();
  expect(t.stage().type).toBe('text');
  expect(t.history.toolbarState.value.canUndo).toBe(false);
});

it('records one step for a format-only or a name-only edit and none for a save that changes nothing', async ({
  onTestFinished,
}) => {
  const t = await quotes();
  onTestFinished(t.dispose);
  t.menu.openEditDialog(t.column('金额'));
  expect(await t.menu.submitEdit()).toBe(true);
  expect(t.history.toolbarState.value.canUndo).toBe(false);

  t.menu.openEditDialog(t.column('金额'));
  t.menu.updateEditDraft({ decimalPlaces: 0 });
  expect(await t.menu.submitEdit()).toBe(true);
  t.menu.openEditDialog(t.column('金额'));
  t.menu.updateEditDraft({ draftName: '专题状态' });
  expect(await t.menu.submitEdit()).toBe(false);
  expect(await t.menu.submitEdit(true)).toBe(true);
  expect(t.amount()).toMatchObject({ label: '专题状态', settings: { decimalPlaces: 0, useGrouping: true } });

  await t.history.undo();
  expect(t.amount()).toMatchObject({ label: '金额', settings: { decimalPlaces: 0 } });
  await t.history.undo();
  expect(t.amount()).toEqual(original);
  expect(t.history.toolbarState.value.canUndo).toBe(false);
});
