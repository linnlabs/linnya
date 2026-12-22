// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { expect, it, onTestFinished as finish } from 'vitest';
import { z } from 'zod';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { columnFormatUndoMigration } from '../base/src/backend/features/baseDocument/migration';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { columnFormatOf } from '../base/src/renderer/features/grid/functions/columnFormat';
import { resolveColumnChoiceDisplay } from '../base/src/renderer/features/grid/functions/gridColumnMenu';
import { BASE_CHOICE_DISPLAYS } from '../base/src/shared/definitions/columnOperations';
import { BASE_COLUMN_TYPE_IDS } from '../base/src/shared/definitions/columnTypes';
import { columnFormat } from '../base/src/shared/features/columnManagement/messages';
import { gridMenu, gridWorkspace } from './fixtures/baseGridMenu';
import { baseWorkspace } from './fixtures/baseProject';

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

const step = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('type'), type: z.enum(BASE_COLUMN_TYPE_IDS) }),
  z.object({ kind: z.literal('format'), settings: columnFormat }),
  z.object({ kind: z.literal('display'), choiceDisplay: z.enum(BASE_CHOICE_DISPLAYS) }),
]);
const usd = { kind: 'format', settings: { currency: 'USD', decimalPlaces: 1 } } as const;

it.each(
  [
    {
      name: '数字改货币再改币种',
      column: { type: 'number', settings: original.settings },
      value: 1234.5,
      steps: [{ kind: 'type', type: 'currency' }, usd],
    },
    {
      name: '连续改两次型，两次都改了格式',
      column: { type: 'number', settings: original.settings },
      value: 0.25,
      steps: [
        { kind: 'type', type: 'currency' },
        usd,
        { kind: 'type', type: 'percent' },
        { kind: 'format', settings: { decimalPlaces: 0, percentDisplay: 'bar' } },
      ],
    },
    {
      name: '数字改文字再改多行，值也跟着转换',
      column: { type: 'number', settings: original.settings },
      value: 12.5,
      steps: [
        { kind: 'type', type: 'text' },
        { kind: 'format', settings: { multiline: true } },
      ],
    },
    {
      name: '日期改时刻再改钟点写法',
      column: { type: 'date', settings: { dateFormat: 'long' } },
      value: '2026-12-22',
      steps: [
        { kind: 'type', type: 'datetime' },
        { kind: 'format', settings: { dateFormat: 'slash', timeFormat: '12h' } },
      ],
    },
    {
      name: '单选改状态再改显示方式',
      column: { type: 'select', options: [{ name: '初稿' }, { name: '定稿' }] },
      value: '初稿',
      steps: [
        { kind: 'type', type: 'status' },
        { kind: 'display', choiceDisplay: 'tag' },
      ],
    },
    {
      name: '文字改单选再改显示方式',
      column: { type: 'text', settings: { multiline: true } },
      value: '初稿',
      steps: [
        { kind: 'type', type: 'select' },
        { kind: 'display', choiceDisplay: 'symbol_text' },
      ],
    },
  ].flatMap(item =>
    // 日期与时刻的格式只在列菜单里改，对话框没有这组控件。
    (item.column.type === 'date' ? (['列菜单'] as const) : (['对话框', '列菜单'] as const)).map(
      entry => ({ ...item, entry })
    )
  )
)('undoes and redoes a type change and the edits after it one step at a time: $name，$entry', async ({ column, value, steps, entry }) => {
  const p = await gridWorkspace();
  await p.add({ type: 'text', name: '标题' });
  await p.add({ name: '内容', ...column });
  await p.command(['write', 'add', p.table, '--file', p.locator], { 标题: '样品', 内容: value });
  const t = gridMenu(p);
  finish(() => {
    t.dispose();
    p.close();
  });
  const rows = z.object({ rows: z.array(z.object({ cells: z.record(z.string(), z.json()) })) });
  const shown = async () => {
    const { type, settings, options } = t.column('内容');
    const page = rows.parse(await p.command(['read', 'rows', p.table]));
    return {
      type,
      // 清空的格式存成空对象，与没设过是同一件事。
      settings: columnFormatOf(type, settings),
      choiceDisplay: resolveColumnChoiceDisplay(t.column('内容')),
      options: options?.map(o => o.name),
      // 重做会重新建选项，ID 与上次不同，按名称比较。
      cells: (options ?? []).reduce(
        (text, option) => option.id ? text.replaceAll(option.id, option.name) : text,
        JSON.stringify(page.rows.map(row => row.cells))
      ),
    };
  };
  const states = [await shown()];
  for (const input of steps) {
    const change = step.parse(input);
    if (change.kind !== 'type' && entry === '列菜单') {
      t.menu.openColumnMenu(t.column('内容').id, document.body);
      await t.menu.triggerSettingCommand(change);
    } else {
      t.menu.openEditDialog(t.column('内容'));
      if (change.kind === 'type') await t.menu.selectChangeTypeTarget(change.type);
      else if (change.kind === 'display') t.menu.updateEditDraft({ choiceDisplay: change.choiceDisplay });
      else t.menu.updateEditDraft({ ...change.settings, typeSettings: change.settings });
      expect(await t.menu.submitEdit()).toBe(true);
    }
    states.push(await shown());
    expect(states.at(-1)).not.toEqual(states.at(-2));
  }
  for (let round = 0; round < 2; round += 1) {
    for (const expected of states.slice(0, -1).reverse()) {
      await t.history.undo();
      expect(await shown()).toEqual(expected);
    }
    expect(t.history.toolbarState.value.canUndo).toBe(false);
    for (const expected of states.slice(1)) {
      await t.history.redo();
      expect(await shown()).toEqual(expected);
    }
    expect(t.history.toolbarState.value.canRedo).toBe(false);
  }
});

it('opens a table upgraded from the previous version and undoes a type change recorded there as before', async () => {
  const p = await baseWorkspace(':memory:', 14);
  finish(p.close);
  const tagId = readLayout(p.db, p.tableId).tableTagId;
  assert(tagId);
  const fields = createSemanticFieldPort(p.db, p.projectId, tagId);
  const [kept, replaced] = ['金额', '运费'].map(name => fields.create({ name, valueType: 'number' }));
  const stored = { ...original.settings };
  p.db.prepare('UPDATE base_documents SET content_json=? WHERE node_id=?').run(
    JSON.stringify({
      formatVersion: 2,
      tableTagId: tagId,
      revision: 5,
      views: [],
      columns: [
        // 改成货币后没有再动格式：布局里仍是数字列的格式。
        { tagId, columnId: kept.id, type: 'number', settings: stored, displayType: 'currency' },
        // 改成货币后又选了美元：原来的格式当时就已丢失。
        { tagId, columnId: replaced.id, type: 'currency', settings: { currency: 'USD' }, displayType: 'currency' },
      ],
    }),
    p.tableId
  );
  const receipt = p.db.prepare(
    "INSERT INTO base_column_changes(change_id,node_id,field_id,tag_id,local_only,before_style,after_style) VALUES(?,?,?,?,1,'number','currency')"
  );
  for (const field of [kept, replaced]) receipt.run(`old-${field.id}`, p.tableId, field.id, tagId);

  columnFormatUndoMigration.up(adaptPluginMigrationDatabase(p.db));
  expect(readLayout(p.db, p.tableId).columns.map(c => c.type)).toEqual(['currency', 'currency']);
  for (const field of [kept, replaced])
    expect(
      changeColumn(p.db, p.projectId, {
        kind: 'undo',
        containerId: p.tableId,
        changeId: `old-${field.id}`,
        expectedLayoutRevision: readLayout(p.db, p.tableId).revision,
      })
    ).toMatchObject({ ok: true });
  expect(readLayout(p.db, p.tableId).columns).toMatchObject([
    { type: 'number', settings: stored },
    { type: 'number', settings: undefined },
  ]);
});
