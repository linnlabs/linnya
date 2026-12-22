import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { createBackendPluginRendererEvent } from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { handleTaskRequest } from '../base/src/backend/adapters/taskIpc';
import { readLayout, readStoredContent } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { executeColumnMessage } from '../base/src/backend/features/columnManagement/executeMessage';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { duplicateRow } from '../base/src/backend/features/gridOperations/duplicateRow';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { gridTaskProjection } from '../base/src/backend/features/tasks/gridProjection';
import {
  columnMessage,
  confirmation,
  createManyResult,
  previewResult,
} from '../base/src/shared/features/columnManagement/messages';
import { changeResult } from '../base/src/shared/features/columnManagement/changeResult';
import { TASK_COLUMN_TYPES } from '../base/src/shared/definitions/taskColumns';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';

const actor = {
  kind: 'run',
  runId: 'base-run',
  rootRunId: 'base-run',
  parentRunId: null,
  toolCallId: null,
  conversationId: 'base-test',
} as const;
const added = z.object({ columnId: z.string() });
const changed = z.object({ changeId: z.string() });
const newRow = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) });
const specs = Object.keys(TASK_COLUMN_TYPES).map(type => ({ type }));

async function fixture() {
  const p = await attachProjectCli(await baseWorkspace());
  const { tableId: table, db, command, locator } = p;
  const layout = () => readLayout(db, table);
  const revision = () => String(layout().revision);
  const add = (input: unknown, exit = 0) =>
    command(['structure', 'column-add', table, revision(), '--file', locator], input, exit);
  const preview = (id: string, type: string, exit = 0) =>
    command(['read', 'column-preview', table, id, type], undefined, exit);
  const convert = async (id: string, type: string) =>
    changed.parse(
      await command(
        ['structure', 'column-confirm', table, id, revision(), type, '--file', locator],
        await preview(id, type)
      )
    ).changeId;
  const undo = (change: string, exit = 0) =>
    command(['structure', 'column-undo', table, revision(), change], undefined, exit);
  const remove = (id: string, exit = 0) =>
    command(['structure', 'column-delete', table, id, revision()], undefined, exit);
  const row = (id: string) => command(['read', 'row', table, id]);
  const task = (args: string[], exit = 0) =>
    command(['task', args[0], table, ...args.slice(1)], undefined, exit, false, actor);
  return { ...p, table, layout, revision, add, preview, convert, undo, remove, row, task };
}

it('resolves a column name before checking permissions, previewing and committing structural changes', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { table, command, revision, layout } = p;
  await p.add([{ type: 'text', name: '编号' }, { type: 'task_acceptance' }]);
  const [key, acceptance] = layout().columns;
  await command(['structure', 'column-unique', table, '编号', revision(), 'on']);
  await command(['structure', 'column-rename', table, '编号', revision(), '单号']);
  expect(layout().columns[0]).toMatchObject({ columnId: key.columnId, unique: true, label: '单号' });
  await p.convert('单号', 'number');
  expect(layout().columns[0]).toMatchObject({ columnId: key.columnId, type: 'number' });
  expect(await p.remove('验收', 1)).toMatchObject({
    code: 'agent_edit_disabled', fieldId: acceptance.columnId,
  });
});

it('reports bulk-created columns in grid order without dropping hidden fields', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { table, command, revision, layout } = p;
  await p.add([{ type: 'text', name: '标题' }, { type: 'text', name: '内部编号' }]);
  const [title, hidden] = layout().columns;
  await command(['structure', 'view-add', table, revision(), '--file', p.locator], {
    id: 'grid', name: '表格', type: 'grid', group: null, rowHeight: 36,
    visibleColumns: [{ columnId: title.columnId }],
    filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] },
  });
  // 每列都插到标题右边，视图顺序与字段创建顺序相反。
  await p.add(specs.map(spec => ({
    ...spec, placement: { anchorColumnId: title.columnId, side: 'right' },
  })));
  const visible = layout().views[0].visibleColumns;
  expect(visible).toHaveLength(specs.length + 1);
  expect(await command(['read', 'structure', table])).toMatchObject({
    columns: [...visible, { columnId: hidden.columnId }],
  });
});

it('creates all nine task columns in one CLI write and completes two submission and review cycles', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { db, table, projectId, command, locator, revision, layout, task } = p;
  expect(await p.add([...specs, { type: 'task_status', name: '进度' }], 1)).toMatchObject({
    code: 'duplicate_task_column',
  });
  expect(layout().columns).toHaveLength(0);
  expect(await p.add(specs)).toMatchObject({
    revision: 1,
    columns: specs.map(() => ({ columnId: expect.any(String) })),
  });
  for (const spec of specs)
    expect(await p.add(spec, 1)).toMatchObject({ code: 'duplicate_task_column' });
  const [status, , , due, , inputs, outputs, prerequisites, acceptance] = layout().columns;
  expect(inputs.targetTagId).toBeUndefined();
  expect(outputs.targetTagId).toBeUndefined();
  expect(prerequisites.targetTagId).toBe(layout().tableTagId);
  assert(acceptance.acceptance && status.options);
  const { passedId, rejectedId } = acceptance.acceptance;
  for (const empty of [[], ['   ']]) {
    expect(await task(['return', 'row', '1', 'revision', ...empty], 2)).toMatchObject({
      code: 'invalid_arguments', message: expect.stringContaining('task return'),
    });
  }
  const structure = await command(['read', 'structure', table]);
  expect(structure).toMatchObject({
    revision: 1,
    columns: Object.values(TASK_COLUMN_TYPES).map(({ name, type, taskRole }) => ({
      label: name,
      type,
      taskRole,
    })),
    agentLockedColumns: [{ columnId: acceptance.columnId, reason: 'acceptance' }],
  });
  const options = z
    .object({
      columns: z.array(
        z.object({
          options: z.array(
            z.object({ name: z.string(), id: z.string(), category: z.string().optional() })
          ),
        })
      ),
    })
    .parse(structure).columns[0].options;
  expect(options.map(o => o.category)).toEqual([
    'triage',
    'todo',
    'doing',
    'review',
    'done',
    'canceled',
  ]);
  const addRow = (cells: Record<string, string>) =>
    command(['write', 'add', table, '--file', locator], cells);
  expect(
    await command(['write', 'add', table, '--file', locator], { 任务状态: '已完成' }, 1)
  ).toMatchObject({ code: 'approval_required' });
  const rowId = newRow.parse(await addRow({ 任务说明: '完成校对', 截止日期: '2026-12-20' }))
    .receipts[0].id;
  const rowsFor = createBaseRows();
  const records = rowsFor(db, projectId).access.records;
  const current = () => {
    const record = records.read(rowId);
    assert(record);
    return record;
  };
  expect(current().values[status.columnId]).toBe(options[0].id);
  expect(await task(['claim', rowId, '1', 'early'], 1)).toMatchObject({ code: 'not_claimable' });
  const updateOptions = (id: string, input: unknown, exit = 0) =>
    command(['structure', 'column-options', table, id, revision(), '--file', locator], input, exit);
  const triaged = await updateOptions(status.columnId, [
    ...options,
    { name: '待核实', category: 'triage' },
  ]);
  const extra = z
    .object({
      options: z.array(z.object({ name: z.string(), id: z.string(), category: z.string() })),
    })
    .parse(triaged).options[6];
  expect(extra.category).toBe('triage');
  expect(
    await updateOptions(status.columnId, [...options, { id: extra.id, name: '待确认' }])
  ).toMatchObject({ unclaimableOptionIds: [options[0].id, extra.id] });
  const updated = await updateOptions(
    status.columnId,
    options.map((o, i) => (i === 0 ? { ...o, category: 'todo' } : o))
  );
  expect(updated).toMatchObject({ unclaimableOptionIds: [] });
  expect(
    await command(
      ['structure', 'column-rename', table, acceptance.columnId, revision(), '结果'],
      undefined,
      1
    )
  ).toMatchObject({ code: 'agent_edit_disabled' });
  expect(
    await command(
      [
        'structure',
        'column-confirm',
        table,
        acceptance.columnId,
        revision(),
        'select',
        '--file',
        locator,
      ],
      await p.preview(acceptance.columnId, 'select'),
      1
    )
  ).toMatchObject({ code: 'agent_edit_disabled' });
  expect(await p.remove(acceptance.columnId, 1)).toMatchObject({ code: 'agent_edit_disabled' });
  expect(await updateOptions(acceptance.columnId, acceptance.options, 1)).toMatchObject({
    code: 'agent_edit_disabled',
  });
  expect(
    await command(
      ['write', 'set', table, rowId, '1', acceptance.columnId, JSON.stringify(passedId)],
      undefined,
      1
    )
  ).toMatchObject({ code: 'agent_edit_disabled' });
  const event = createBackendPluginRendererEvent({
    rendererSessionId: 'reviewer',
    signal: new AbortController().signal,
  });
  function review(action: 'return' | 'approve') {
    const revision = current().revision;
    const reply = handleTaskRequest(db, rowsFor, event, {
      action,
      rowId,
      table,
      revision,
      key: action,
      note: action === 'return' ? '核对引文' : '通过',
    });
    expect(reply).toMatchObject({ ok: true, result: { version: revision + 1 } });
    expect(current().values).toMatchObject({
      [acceptance.columnId]: action === 'approve' ? passedId : rejectedId,
      [status.columnId]: action === 'approve' ? options[4].id : options[0].id,
    });
  }
  for (const action of ['return', 'approve'] as const) {
    await task(['claim', rowId, String(current().revision), `claim-${action}`]);
    await task(['submit', rowId, String(current().revision), `submit-${action}`, '已完成校对']);
    expect(current().values[acceptance.columnId]).toBeUndefined();
    await p.row(rowId);
    review(action);
    await p.row(rowId);
  }
  const copy = rowsFor(db, projectId);
  const duplicated = duplicateRow(copy, {
    containerId: table,
    rowId,
    expectedVersion: current().revision,
  });
  assert(duplicated.ok);
  expect(records.read(duplicated.result.rowId)?.values[acceptance.columnId]).toBeUndefined();
  // 截止日期改成文字曾导致任务查询与网格整表不可用。
  const change = await p.convert(due.columnId, 'text');
  expect(layout().columns.find(c => c.columnId === due.columnId)?.taskRole).toBeUndefined();
  expect(current().values[due.columnId]).toBe('2026-12-20');

  expect(await task(['list'])).toHaveLength(1);
  expect(await task(['next'])).toMatchObject({ roles: { instructions: '完成校对' } });
  expect(gridTaskProjection(db, projectId, records, table)?.row(current())).toMatchObject({
    rowId,
  });
  await p.undo(change);
  expect(layout().columns.find(c => c.columnId === due.columnId)).toMatchObject({
    taskRole: 'due',
    type: 'date',
  });
});

it.for(['recategorize', 'remove', 'undo'])(
  'preserves an active handoff when an option edit would invalidate its status (%s)',
  async (operation, { onTestFinished }) => {
    const p = await fixture();
    onTestFinished(p.close);
    const { table, command, locator, revision, task, layout } = p;
    await p.add({ type: 'task_status' });
    const [status] = layout().columns;
    assert(status.options);
    const edit = (options: unknown, exit = 0) => command(
      ['structure', 'column-options', table, status.columnId, revision(), '--file', locator], options, exit
    );
    const change = changed.parse(await edit([{ name: '初审中', category: 'doing' }, ...status.options]));
    const before = layout();
    const options = before.columns[0].options;
    assert(options);
    const id = newRow.parse(await command(['write', 'add', table, '--file', locator], { 任务状态: '待办' })).receipts[0].id;
    await task(['claim', id, '1', 'start']);
    const held = await p.row(id);
    const replacement = operation === 'remove'
      ? options.slice(1)
      : [{ ...options[0], category: 'done' }, ...options.slice(1)];
    const apply = (exit: number) => operation === 'undo' ? p.undo(change.changeId, exit) : edit(replacement, exit);
    expect(await apply(1)).toMatchObject({ code: 'task_status_claimed', claimedCount: 1 });
    expect(layout()).toEqual(before);
    expect(await p.row(id)).toEqual(held);
    await task(['release', id, '3', 'release']);
    await apply(0);
    await task(['claim', id, '5', 'again']);
  }
);

it('checks claims again at confirmation and blocks deletion and undo from both entry points', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { db, table, projectId, revision, task, command } = p;
  const { columnId } = added.parse(
    await p.add({ type: 'select', name: '阶段', options: [{ name: '未分类' }] })
  );
  expect(await p.preview(columnId, 'task_status', 1)).toMatchObject({
    code: 'task_status_missing_todo',
  });
  await command(
    ['structure', 'column-options', table, columnId, revision(), '--file', p.locator],
    [
      { name: '排队', category: 'todo' },
      { name: '开始', category: 'doing' },
    ]
  );
  await p.add({ type: 'text', name: '标题' });
  const enabled = await p.convert(columnId, 'task_status');
  const target = { containerId: table, columnId, type: 'status' as const };
  const preview = previewResult.parse(previewColumnType(db, projectId, target));
  assert(preview.ok);
  const ids = [];
  for (const key of ['first', 'second']) {
    const id = newRow.parse(
      await command(['write', 'add', table, '--file', p.locator], { 标题: `核对 ${key}`, 阶段: '排队' })
    ).receipts[0].id;
    ids.push(id);
    await task(['claim', id, '1', key]);
  }
  const blocked = await p.preview(columnId, 'status', 1);
  for (const detail of ['核对 first', '核对 second', ...ids])
    expect(blocked).toMatchObject({ message: expect.stringContaining(detail) });
  const refused = { code: 'task_status_claimed', claimedCount: 2, message: expect.stringContaining(ids[0]) };
  const expectedLayoutRevision = p.layout().revision;
  // 删掉最后一个待办也会让全部领取失去释放目标。
  const options = p.layout().columns.find(c => c.columnId === columnId)?.options;
  assert(options);
  expect(changeColumn(db, projectId, {
    kind: 'options', containerId: table, columnId, expectedLayoutRevision,
    options: options.filter(o => o.category !== 'todo'),
  })).toMatchObject(refused);
  expect(
    changeResult.parse(
      changeColumn(db, projectId, {
        kind: 'confirm',
        ...target,
        confirmation: preview.result,
        expectedLayoutRevision,
      })
    )
  ).toMatchObject(refused);
  expect(
    changeColumn(db, projectId, {
      kind: 'remove',
      containerId: table,
      columnId,
      expectedLayoutRevision,
    })
  ).toMatchObject(refused);
  for (const type of ['status', 'text', 'select'])
    expect(await p.preview(columnId, type, 1)).toMatchObject(refused);
  expect(await p.remove(columnId, 1)).toMatchObject(refused);
  expect(await p.undo(enabled, 1)).toMatchObject(refused);
  for (const id of ids) await task(['release', id, '3', id]);
  await p.undo(enabled);
  expect(await task(['list'], 1)).toMatchObject({ code: 'not_task_table' });
});

it('restores task settings unless a replacement exists, and duplicates only ordinary column data', async ({
  onTestFinished,
}) => {
  const p = await fixture();
  onTestFinished(p.close);
  const { db, projectId, table, layout, command, revision } = p;
  const request = {
    containerId: table,
    expectedLayoutRevision: 0,
    columns: [
      { ...TASK_COLUMN_TYPES.task_due, viewId: null },
      { ...TASK_COLUMN_TYPES.task_brief, viewId: null },
    ],
  };
  const result = createManyResult.parse(
    executeColumnMessage(db, projectId, columnMessage.parse({ op: 'columnCreateMany', request }))
  );
  assert(result.ok);
  const [due, brief] = result.result.columns.map(c => c.columnId);
  const find = (id: string) => layout().columns.find(c => c.columnId === id);
  const ordinary = await p.convert(brief, 'text');
  expect(find(brief)?.taskRole).toBeUndefined();
  await p.undo(ordinary);
  expect(find(brief)?.taskRole).toBe('instructions');
  const replacement = await p.convert(brief, 'text');
  await p.add({ type: 'task_brief', name: '新说明' });
  expect(await p.undo(replacement)).toMatchObject({
    skippedTaskRole: 'instructions',
    message: expect.stringContaining('普通列'),
  });
  expect(find(brief)?.taskRole).toBeUndefined();
  const restore = changed.parse(await p.remove(due));
  await p.undo(restore.changeId);
  expect(find(due)?.taskRole).toBe('due');
  const remove = changed.parse(await p.remove(due));
  await p.add({ type: 'task_due', name: '交期' });
  expect(await p.undo(remove.changeId)).toMatchObject({ skippedTaskRole: 'due' });
  expect(find(due)?.taskRole).toBeUndefined();
  for (const type of ['task_acceptance', 'task_prerequisites'])
    expect(await p.preview(brief, type, 1)).toMatchObject({ code: 'task_column_create_only' });
  const cross = await p.convert(brief, 'task_assignee');
  expect(find(brief)).toMatchObject({ type: 'assignee', taskRole: 'assignee' });
  await p.undo(cross);
  expect(find(brief)?.type).toBe('text');
  await command(['structure', 'view-add', table, revision(), '--file', p.locator], {
    id: 'grid',
    name: '表格',
    type: 'grid',
    group: null,
    rowHeight: 36,
    filter: { kind: 'all', terms: [] },
    order: { hasSort: false, sorts: [] },
  });
  const original = layout().columns.find(c => c.taskRole === 'due');
  assert(original);
  const copy = added.parse(
    await command([
      'structure',
      'column-duplicate',
      table,
      original.columnId,
      revision(),
      'grid',
      '--allow-similar',
    ])
  );
  expect(find(copy.columnId)?.type).toBe('date');
  expect(find(copy.columnId)?.taskRole).toBeUndefined();
});

it('upgrades both layouts sharing a tag once, preserving acceptance IDs, triage and unrelated namespaces', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace(':memory:', 12);
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId } = p;
  const tag = readLayout(db, tableId).tableTagId;
  assert(tag);
  const fields = createSemanticFieldPort(db, projectId, tag);
  const stage = fields.create({
    name: '阶段',
    valueType: 'select',
    options: [
      { name: '待定', category: 'todo' },
      { name: '待办', category: 'todo' },
    ],
  });
  const due = fields.create({ name: '日期', valueType: 'date' });
  const verdict = fields.create({
    name: '结论',
    valueType: 'select',
    options: [{ name: '驳回' }, { name: '合格' }],
  });
  const checked = fields.create({ name: '验收', valueType: 'checkbox' });
  fields.setBindings('base', { status: stage.id, due: due.id });
  fields.setBindings('calendar', { end: due.id });
  const write = db.prepare('UPDATE base_documents SET content_json=? WHERE node_id=?');
  for (const id of [tableId, otherId]) {
    const select = id === tableId;
    const gate = select ? verdict : checked;
    write.run(
      JSON.stringify({
        formatVersion: 2,
        tableTagId: tag,
        revision: 7,
        views: [],
        columns: [
          {
            tagId: tag,
            columnId: stage.id,
            type: 'select',
            unclaimableOptionIds: [stage.options[0].id],
          },
          { tagId: tag, columnId: due.id, type: 'date' },
          { tagId: tag, columnId: gate.id, type: gate.valueType },
        ],
        approvalGate: { columnId: gate.id, value: select ? verdict.options[1].id : true },
      }),
      id
    );
  }
  // 真实升级会接着跑完后面的版本，改型要写它们新增的列。
  for (const migration of p.plugin.pluginMigrations ?? [])
    if (migration.version > 12)
      db.transaction(() => migration.up(adaptPluginMigrationDatabase(db))).immediate();
  expect(fields.bindings('base')).toEqual({});
  expect(fields.bindings('calendar')).toEqual({ end: due.id });
  expect(readStoredContent(p.hookDb, tableId)).not.toHaveProperty('approvalGate');
  const first = readLayout(db, tableId),
    second = readLayout(db, otherId);
  expect(first.columns[2].acceptance).toEqual({
    passedId: verdict.options[1].id,
    rejectedId: verdict.options[0].id,
  });
  expect(second.columns[2]).toMatchObject({ type: 'checkbox', agentEditable: false });
  expect(second.columns[3]).toMatchObject({ type: 'select', taskRole: 'acceptance' });
  for (const layout of [first, second])
    expect(layout.columns[0]).toMatchObject({
      taskRole: 'status',
      type: 'status',
      unclaimableOptionIds: [stage.options[0].id],
    });
  const target = { containerId: tableId, columnId: stage.id, type: 'status' as const };
  const preview = previewColumnType(db, projectId, target);
  assert(preview.ok);
  expect(
    changeColumn(db, projectId, {
      ...target,
      kind: 'confirm',
      expectedLayoutRevision: first.revision,
      confirmation: preview.result,
    })
  ).toMatchObject({ ok: true });
  expect(readLayout(db, tableId).columns[0].taskRole).toBeUndefined();
  expect(readLayout(db, otherId)).toEqual(second);
});

it.for(['add', 'convert', 'rename'])(
  'discards a mismatched shared role on the next layout write (%s) even if the other table undoes the change',
  async (operation, { onTestFinished }) => {
    const p = await fixture();
    onTestFinished(p.close);
    const { db, projectId, table, otherId, layout } = p;
    await p.add([
      { type: 'task_due', name: '交期' },
      { type: 'date', name: '计划日期' },
      { type: 'task_status' },
    ]);
    const [due, date, status] = layout().columns;
    const stored = () => readStoredContent(p.hookDb, table);
    const before = stored();
    editLayout(db, projectId, otherId, 0, { kind: 'bind', columns: [due] });
    const target = { containerId: otherId, columnId: due.columnId, type: 'text' as const };
    const preview = previewColumnType(db, projectId, target);
    assert(preview.ok);
    const result = changeColumn(db, projectId, {
      kind: 'confirm',
      ...target,
      expectedLayoutRevision: preview.result.expectedLayoutRevision,
      confirmation: preview.result,
    });
    assert(result.ok && result.result.changeId);
    expect(layout().columns[0].type).toBe('text');
    expect(layout().columns[0].taskRole).toBeUndefined();
    if (operation === 'convert') await p.preview(date.columnId, 'task_due');
    expect(stored()).toEqual(before);
    if (operation === 'add') await p.add({ type: 'task_due', name: '截稿日' });
    if (operation === 'convert') await p.convert(date.columnId, 'task_due');
    if (operation === 'rename')
      await p.command([
        'structure',
        'column-rename',
        table,
        date.columnId,
        p.revision(),
        '计划发布',
      ]);
    const written = stored();
    assert(written.formatVersion === 2);
    expect(written.columns[0].taskRole).toBeUndefined();
    expect(written.columns[2].unclaimableOptionIds).toEqual(status.unclaimableOptionIds);
    expect(
      changeColumn(db, projectId, {
        kind: 'undo',
        containerId: otherId,
        expectedLayoutRevision: result.result.revision,
        changeId: result.result.changeId,
      })
    ).toMatchObject({ ok: true });
    expect(layout().columns[0].type).toBe('date');
    expect(layout().columns[0].taskRole).toBeUndefined();
    expect(layout().columns.filter(c => c.taskRole === 'due')).toHaveLength(
      operation === 'rename' ? 0 : 1
    );
  }
);

it.for(['text', 'multi_select'])(
  'rejects a %s conversion without a todo category at preview and confirmation, then accepts categorized options',
  async (type, { onTestFinished }) => {
    const p = await fixture();
    onTestFinished(p.close);
    const { table, command, locator, revision, layout } = p;
    const { columnId } = added.parse(
      await p.add({
        type,
        name: '进度',
        ...(type === 'multi_select' && { options: [{ name: '待办' }] }),
      })
    );
    const rowId = newRow.parse(
      await command(['write', 'add', table, '--file', locator], {
        进度: type === 'text' ? '待办' : ['待办'],
      })
    ).receipts[0].id;
    const before = layout();
    const row = await p.row(rowId);
    const missing = {
      code: 'task_status_missing_todo',
      message: expect.stringContaining(
        '请先将此列更改为“状态”类型，并为选项设置类别，再更改为“任务状态”。'
      ),
    };
    expect(await p.preview(columnId, 'task_status', 1)).toMatchObject(missing);
    // 同一存储目标的有效预览也不能代替任务用途校验。
    const plan = confirmation.parse(await p.preview(columnId, 'status'));
    expect(
      await command(
        [
          'structure',
          'column-confirm',
          table,
          columnId,
          revision(),
          'task_status',
          '--file',
          locator,
        ],
        { ...plan, taskRole: 'status' },
        1
      )
    ).toMatchObject(missing);
    expect(layout()).toEqual(before);
    expect(await p.row(rowId)).toEqual(row);
    if (type === 'text') await p.convert(columnId, 'status');
    const option = layout().columns[0].options?.[0];
    assert(option);
    await command(
      ['structure', 'column-options', table, columnId, revision(), '--file', locator],
      [{ ...option, category: 'todo' }]
    );
    await p.convert(columnId, 'task_status');
    expect(layout().columns[0]).toMatchObject({
      taskRole: 'status',
      options: [{ id: option.id, category: 'todo' }],
    });
  }
);
