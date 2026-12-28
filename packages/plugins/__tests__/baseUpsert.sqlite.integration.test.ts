import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { attachProjectCli } from './fixtures/baseCli';
import { taskTable } from './fixtures/baseTaskTable';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';

it('matches exact active keys, replays the original receipt and rejects ambiguous or protected updates', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command, locator } = p;
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', locator];
  const keyed = [...upsert, '--idempotency-key', 'first'];
  const initial = [{ 提纲: '001', 交期: '2026-12-16' }, { 提纲: '1' }];
  const added = await command(keyed, initial);
  expect(added).toMatchObject({ createdCount: 2, updatedCount: 0 });
  const [first, second] = z
    .object({ receipts: z.array(z.object({ id: z.string() })) })
    .parse(added).receipts;
  expect(await command(upsert, [{ 提纲: '001', 级别: '紧急' }, { 提纲: '002' }])).toMatchObject({
    createdCount: 1,
    updatedCount: 1,
    receipts: [{ op: 'set', id: first.id, revision: 2 }, { op: 'add' }],
  });
  expect(await command(keyed, initial)).toEqual(added);
  expect(await command(keyed, { 提纲: '003' }, 1)).toMatchObject({ code: 'idempotency_conflict' });
  expect(p.records.read(first.id)?.values[roles.due]).toBe('2026-12-16');
  expect(await command(['read', 'find', table, '001', '--field', '提纲'])).toMatchObject({
    matches: [{ rowId: first.id, version: 2 }],
  });
  expect(await command(upsert, { 提纲: '001', 交付环节: null }, 1)).toMatchObject({
    code: 'task_action_required',
  });
  expect(await command(upsert, [{ 提纲: '003' }, { 提纲: '003' }], 1)).toMatchObject({
    code: 'duplicate_match_value',
  });
  expect(await command(upsert, { 提纲: '  ' }, 1)).toMatchObject({ code: 'invalid_match_value' });
  const other = p.seed({ [roles.instructions]: '1', [roles.status]: p.todo });
  expect(await command(upsert, [{ 提纲: '003' }, { 提纲: '1' }], 1)).toMatchObject({
    code: 'ambiguous_match',
    rowIds: expect.arrayContaining([other, second.id]),
    committed: 0,
  });
  expect(await command(['read', 'find', table, '003'])).toMatchObject({ matches: [] });
  await command(['write', 'delete', table, other, '1']);
  expect(await command(upsert, { 提纲: '1', 级别: '常规' })).toMatchObject({ updatedCount: 1 });
  expect(await p.cli(['task', 'claim', table, first.id, '2', 'start'])).toMatchObject({ ok: true });
  expect(await command(upsert, { 提纲: '001', 级别: '常规' }, 1)).toMatchObject({
    code: 'already_claimed',
  });
  expect(
    changeColumn(p.db, p.projectId, {
      kind: 'agentAccess',
      containerId: table,
      expectedLayoutRevision: p.layout().revision,
      columnId: roles.priority,
      agentEditable: false,
    })
  ).toMatchObject({ ok: true });
  p.acceptance();
  expect(await command(upsert, { 提纲: '1', 级别: '紧急', 验收: '通过' }, 1)).toMatchObject({
    code: 'agent_edit_disabled',
    issuesTotal: 2,
    issues: [
      { column: '级别', code: 'agent_edit_disabled' },
      { column: '验收', code: 'agent_edit_disabled' },
    ],
  });
});

it('previews the same matched CSV updates, inserts and conflicts as strict and skip-invalid import', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command } = p;
  const seed = (name: string) => p.seed({ [roles.instructions]: name, [roles.status]: p.todo });
  const id = seed('更新');
  seed('重复');
  seed('重复');
  const held = seed('已领');
  expect(await p.cli(['task', 'claim', table, held, '1', 'busy'])).toMatchObject({ ok: true });
  await writeFile(
    join(p.directory, 'rows.csv'),
    '编号,交期,备注\n更新,2026-12-17,甲\n新增,2026-12-18,乙\n重复,,丙\n已领,2026-12-19,丁\n无效,不是日期,戊\n,2026-12-11,己'
  );
  const args = [
    table,
    '--file',
    'conversation:/rows.csv',
    '--match',
    '提纲',
    '--fields',
    JSON.stringify({ 编号: roles.instructions }),
    '--create-types',
    '{"备注":"text"}',
  ];
  const counts = { createdCount: 1, updatedCount: 1, conflictCount: 4 };
  const revision = p.layout().revision;
  expect(await command(['csv', 'preview', ...args])).toMatchObject({
    ...counts,
    invalidCells: 4,
    issuesTotal: 4,
    issuesTruncated: false,
    issues: [{ row: 4 }, { row: 5 }, { row: 6 }, { row: 7 }],
  });
  const load = ['csv', 'import', ...args, '--key', 'test-csv', '--revision', String(revision)];
  expect(await command(load, undefined, 1)).toMatchObject({
    result: { ...counts, committed: 0, failedRow: 4 },
  });
  expect(p.layout().revision).toBe(revision);
  expect(p.records.read(id)?.revision).toBe(1);
  const result = await command([...load, '--skip-invalid']);
  const partial = {
    createdCount: 1,
    updatedCount: 2,
    conflictCount: 3,
    committed: 3,
    skipped: [
      { row: 4, matchValue: '重复' },
      { row: 6, matchValue: '无效' },
      { row: 7, matchValue: '' },
    ],
    skippedCells: [{ row: 5, column: '交期', matchValue: '已领' }],
  };
  expect(result).toMatchObject({ ...partial, created: [{ row: 3 }] });
  expect(await command([...load, '--skip-invalid'])).toMatchObject(partial);
  const extra = p.layout().columns.find(c => c.label === '备注');
  if (!extra) throw new Error('缺少导入时新建的备注列');
  expect(p.records.read(held)?.values[extra.columnId]).toBe('丁');
  expect(p.records.read(id)).toMatchObject({ revision: 2, values: { [roles.due]: '2026-12-17' } });
  expect(await command(['read', 'find', table, '新增'])).toMatchObject({
    matches: [{ version: 1 }],
  });
});

it('reports the full CSV issue count and gives usable examples to correct batch and relation inputs', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { command, table, locator } = p;
  await writeFile(join(p.directory, 'invalid.csv'), '交期\n' + '不是日期\n'.repeat(23));
  expect(
    await command(['csv', 'preview', table, '--file', 'conversation:/invalid.csv'])
  ).toMatchObject({
    issuesTotal: 23,
    issuesTruncated: true,
    issues: expect.objectContaining({ length: 20 }),
  });
  const batch = ['write', 'batch', table, '--file', locator];
  const failure = z.object({
    message: z.string(),
    failedIndex: z.number(),
    committed: z.literal(0),
  });
  const op = failure.parse(await command(batch, [{ op: 'update', cells: {} }], 1));
  for (const name of ['add', 'set', 'delete', 'restore', 'move'])
    expect(op.message).toContain(name);
  const row = p.seed({ [p.roles.instructions]: '序言', [p.roles.status]: p.todo });
  const add = (value: unknown) => [{ op: 'add', cells: { 依赖章节: value } }];
  const relation = failure.parse(await command(batch, add([row]), 1));
  expect(relation.message).toContain('"targets"');
  expect(relation.message).toContain('"record"');
  expect(
    await command(batch, add({ kind: 'relation', targets: [{ kind: 'record', id: row }] }))
  ).toMatchObject({ committed: 1 });
});

it('applies direct task transitions in every staged write and rolls back a blocked batch', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, command, locator, roles } = p;
  const row = p.seed({ [roles.instructions]: '稿件一', [roles.status]: p.todo });
  const batch = ['write', 'batch', table, '--file', locator];
  const done = { op: 'set', rowId: row, revision: 1, cells: { 交付环节: '定稿' } };
  expect(
    await command(batch, [done, { op: 'add', cells: { 交付环节: '不存在的选项' } }], 1)
  ).toMatchObject({ code: 'invalid_cell', committed: 0 });
  expect(await command(batch, [done, { op: 'add', cells: { 交付环节: '校稿' } }])).toMatchObject({
    committed: 2,
    strandedTasks: { doing: 0, review: 1 },
  });
  await command(['write', 'set-column', table, '交付环节', '--file', locator], {
    rows: [{ rowId: row, expectedVersion: 2 }],
    value: '弃稿',
  });
  expect(
    await command(['write', 'upsert', table, '--key', '提纲', '--file', locator], {
      提纲: '稿件一',
      交付环节: '排队',
    })
  ).toMatchObject({ updatedCount: 1 });
  expect(p.records.read(row)).toMatchObject({ revision: 4, values: { [roles.status]: p.todo } });
});

it('syncs five task states without taking ownership, repeats safely and rejects the whole sync behind a gate', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command, records } = p;
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  const rows = ['排队', '写作中', '校稿', '弃稿', '定稿'].map((交付环节, index) => ({
    提纲: `外部编号${index}`,
    交付环节,
  }));
  const existing = p.seed({ [roles.instructions]: rows[0].提纲, [roles.status]: p.doing });
  const { id: gate } = p.acceptance();
  expect(await command(upsert, rows, 1)).toMatchObject({
    code: 'approval_required',
    committed: 0,
    failedIndex: 4,
  });
  expect(records.count({ containerId: table }).total).toBe(1);
  expect(records.read(existing)?.values[roles.status]).toBe(p.doing);
  expect(
    changeColumn(p.db, p.projectId, {
      kind: 'remove',
      containerId: table,
      columnId: gate,
      expectedLayoutRevision: p.layout().revision,
    })
  ).toMatchObject({ ok: true });
  const keyed = [...upsert, '--idempotency-key', 'sync'];
  const first = await command(keyed, rows);
  const strandedTasks = {
    doing: 1,
    review: 1,
    message: expect.stringContaining(
      '执行任务前请使用 task claim 领取，完成后使用 task submit 交付'
    ),
  };
  expect(first).toMatchObject({ createdCount: 4, updatedCount: 1, strandedTasks });
  expect(await command(keyed, rows)).toEqual(first);
  const { receipts } = z
    .object({ receipts: z.array(z.object({ id: z.string(), revision: z.number() })) })
    .parse(first);
  const snapshot = () => receipts.map(({ id }) => records.read(id));
  const before = snapshot();
  expect(before.map(row => row?.values[roles.status])).toEqual([
    p.todo,
    p.doing,
    p.review,
    p.canceled,
    p.done,
  ]);
  expect(before.every(row => row?.claimedByConversationId === null)).toBe(true);
  // 不带幂等键再同步，走实际匹配写入，不能重复创建或产生领取、交付或新版本。
  expect(await command(upsert, rows)).toMatchObject({
    createdCount: 0,
    updatedCount: 5,
    strandedTasks,
  });
  expect(snapshot()).toEqual(before);
  expect(records.count({ containerId: table }).total).toBe(5);
  expect(p.ui({ action: 'notes', table, rowId: receipts[2].id })).toMatchObject({ result: [] });
  expect(
    await p.cli(['task', 'claim', table, existing, String(receipts[0].revision), 'take'], 'another')
  ).toMatchObject({ ok: true });
  expect(await command(upsert, rows, 1)).toMatchObject({ code: 'already_claimed', committed: 0 });
  expect(records.read(existing)?.claimedByConversationId).toBe('another');
});

it('repeats a sync over approved and held rows, skips their unchanged cells and still blocks real changes', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command, records } = p;
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  const status = p.layout().columns.find(c => c.columnId === roles.status);
  p.acceptance();
  const approved = p.seed({ [roles.instructions]: '甲', [roles.status]: p.done });
  const held = p.seed({
    [roles.instructions]: '乙',
    [roles.status]: p.todo,
    [roles.due]: '2026-12-20',
  });
  expect(
    await p.cli(
      ['task', 'claim', table, held, String(records.read(held)?.revision), 'take'],
      'another'
    )
  ).toMatchObject({ ok: true });
  const name = (category: string) => status?.options?.find(o => o.category === category)?.name;
  const due = p.layout().columns.find(c => c.columnId === roles.due)?.label;
  if (!due) throw new Error('缺少到期列');
  const rows = [
    { 提纲: '甲', 交付环节: name('done') },
    { 提纲: '乙', 交付环节: name('doing'), [due]: '2026-12-20' },
    { 提纲: '丙', 交付环节: name('todo') },
  ];
  const before = [approved, held].map(id => records.read(id));
  expect(await command(upsert, rows)).toMatchObject({ createdCount: 1, updatedCount: 2 });
  expect([approved, held].map(id => records.read(id))).toEqual(before);
  // 人写的“已完成”仍记在人名下，同步没有把它改记成 Agent。
  const source = await command(['read', 'row', table, approved, '--sources']);
  expect(source).toMatchObject({ sources: { [roles.status]: { kind: 'user' } } });
  expect(
    await command(upsert, [{ 提纲: '乙', 交付环节: name('doing'), [due]: '2026-12-21' }], 1)
  ).toMatchObject({ code: 'already_claimed', committed: 0 });
  expect(await command(upsert, [{ 提纲: '丙', 交付环节: name('done') }], 1)).toMatchObject({
    code: 'approval_required',
    committed: 0,
  });
});

it('keeps a task under review until the user decides, even when an agent tries to go through todo', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command, records } = p;
  const options = p.layout().columns.find(c => c.columnId === roles.status)?.options ?? [];
  const option = (category: string) => {
    const found = options.find(o => o.category === category);
    if (!found) throw new Error(`Missing ${category} option`);
    return found;
  };
  const waiting = p.seed({ [roles.instructions]: '待审稿', [roles.status]: option('review').id });
  const before = records.read(waiting);
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  for (const category of ['todo', 'doing', 'canceled', 'done'])
    expect(await command(upsert, [{ 提纲: '待审稿', 交付环节: option(category).name }], 1)).toMatchObject({
      code: 'approval_required',
      committed: 0,
    });
  expect(records.read(waiting)).toEqual(before);
});

it('reports only synced rows in add, matched CSV and replay, and restarts duplicates and linked tasks in todo', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command, records } = p;
  const added = await command(['write', 'add', table, '--file', p.locator], {
    提纲: '外部',
    交付环节: '写作中',
  });
  expect(added).toMatchObject({ strandedTasks: { doing: 1, review: 0 } });
  const row = z.object({ receipts: z.array(z.object({ id: z.string() })) }).parse(added)
    .receipts[0].id;
  const copy = z
    .object({ rowId: z.string() })
    .parse(await command(['write', 'duplicate', table, row, '1']));
  expect(records.read(copy.rowId)?.values[roles.status]).toBe(p.todo);
  const link = z
    .object({ targetRowId: z.string() })
    .parse(
      await command(['write', 'link-new', table, row, '1', roles.prerequisites, table, '关联'])
    );
  expect(records.read(link.targetRowId)?.values[roles.status]).toBe(p.todo);
  const args = [table, '--file', 'conversation:/sync.csv', '--match', '提纲'];
  await writeFile(
    join(p.directory, 'sync.csv'),
    '提纲,交付环节\n关联,校稿\n新增,写作中\n完成,定稿'
  );
  const counts = {
    createdCount: 2,
    updatedCount: 1,
    conflictCount: 0,
    strandedTasks: { doing: 1, review: 1 },
  };
  expect(await command(['csv', 'preview', ...args])).toMatchObject({ ...counts, issues: [] });
  const load = [
    'csv',
    'import',
    ...args,
    '--key',
    'matched-sync',
    '--revision',
    String(p.layout().revision),
  ];
  expect(await command(load)).toMatchObject({ ...counts, committed: 3 });
  expect(await command(load)).toMatchObject({ ...counts, committed: 3 });
  expect(records.read(link.targetRowId)).toMatchObject({
    claimedByConversationId: null,
    values: { [roles.status]: p.review },
  });
});

it('reports only changed user cells, keeps unchanged sources and replays the original sync summary', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command } = p;
  const id = p.seed({
    [roles.instructions]: '外部1',
    [roles.due]: '2026-01-01',
    [roles.status]: p.todo,
  });
  const args = [table, '--file', 'conversation:/sync.csv', '--match', '提纲'];
  await writeFile(join(p.directory, 'sync.csv'), '提纲,交期,交付环节\n外部1,2026-01-02,排队');
  const load = [
    'csv',
    'import',
    ...args,
    '--revision',
    String(p.layout().revision),
    '--key',
    'overwrite',
  ];
  const counts = {
    matchedCount: 1,
    changedCount: 1,
    userOverwritesTotal: 1,
    userOverwrites: [{ row: 2, matchValue: '外部1', column: '交期' }],
  };
  expect(await command(['csv', 'preview', ...args])).toMatchObject(counts);
  const actor = {
    kind: 'run',
    runId: 'sync',
    rootRunId: 'sync',
    parentRunId: null,
    conversationId: 'base-test',
    toolCallId: 'import',
  } as const;
  expect(await command(load, undefined, 0, false, actor)).toMatchObject(counts);
  expect(await command(load, undefined, 0, false, actor)).toMatchObject(counts);
  expect(await command(['read', 'row', table, id, '--sources'])).toMatchObject({
    sources: { [roles.instructions]: { kind: 'user' }, [roles.due]: { kind: 'run' } },
  });
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  expect(await command(upsert, { 提纲: '外部1', 交期: '2026-01-02' })).toMatchObject({
    matchedCount: 1,
    updatedCount: 1,
    changedCount: 0,
    userOverwritesTotal: 0,
  });
  expect(await command(upsert, { 提纲: '外部1', 交付环节: '校稿' })).toMatchObject({
    matchedCount: 1,
    changedCount: 1,
    userOverwrites: [{ row: 1, matchValue: '外部1', column: '交付环节' }],
  });
});

it('skips only protected task cells, leaves blocked-only rows intact and counts approval separately', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, records, command } = p;
  p.acceptance();
  const field = z
    .object({ columnId: z.string() })
    .parse(
      await command(
        ['structure', 'column-add', table, String(p.layout().revision), '--file', p.locator],
        { name: '编号', type: 'text' }
      )
    ).columnId;
  const [held, gated, only] = ['甲', '乙', '丙'].map(key =>
    p.seed({ [field]: key, [roles.status]: p.todo })
  );
  expect(await p.cli(['task', 'claim', table, held, '1', 'busy'])).toMatchObject({ ok: true });
  const args = [table, '--file', 'conversation:/sync.csv', '--match', '编号'];
  await writeFile(
    join(p.directory, 'sync.csv'),
    '编号,交付环节,级别,提纲\n甲,排队,紧急,补充说明\n乙,定稿,,待审核\n丙,定稿,,\n丁,定稿,,新增\n戊,不存在,错误,不应写入'
  );
  const load = [
    'csv',
    'import',
    ...args,
    '--revision',
    String(p.layout().revision),
    '--key',
    'partial',
  ];
  expect(await command(load, undefined, 1)).toMatchObject({ result: { committed: 0 } });
  const result = {
    matchedCount: 3,
    changedCount: 2,
    createdCount: 1,
    conflictCount: 1,
    approvalRequiredCount: 3,
    skippedCells: expect.arrayContaining([
      ...[['交付环节', '排队'], ['级别', '紧急']].map(([column, value]) => expect.objectContaining({
        row: 2, column, value, matchValue: '甲', code: 'already_claimed',
        reason: expect.stringContaining('editor'),
        records: [{ rowId: held, title: null }],
        claim: { kind: 'claimed', conversationId: 'editor', conversationTitle: null, agentLabel: null, at: expect.any(Number) },
      })),
      expect.objectContaining({
        row: 3, column: '交付环节', value: '定稿', matchValue: '乙',
        code: 'approval_required', records: [{ rowId: gated, title: null }],
      }),
      expect.objectContaining({
        row: 5, column: '交付环节', value: '定稿', matchValue: '丁', code: 'approval_required',
      }),
    ]),
  };
  expect(await command(['csv', 'preview', ...args, '--skip-invalid'])).toMatchObject(result);
  for (let i = 0; i < 2; i++)
    expect(await command([...load, '--skip-invalid'])).toMatchObject({
      ...result,
      committed: 3,
      skipped: [
        { row: 4, matchValue: '丙', code: 'approval_required', value: '定稿' },
        { row: 6, matchValue: '戊', issues: [
          { column: '交付环节', code: 'invalid_cell', value: '不存在' },
          { column: '级别', code: 'invalid_cell', value: '错误' },
        ] },
      ],
    });
  expect(records.read(held)).toMatchObject({
    claimedByConversationId: 'editor',
    values: { [roles.status]: p.doing, [roles.instructions]: '补充说明' },
  });
  expect(records.read(held)?.values[roles.priority]).toBeUndefined();
  expect(records.read(gated)?.values).toMatchObject({
    [roles.status]: p.todo,
    [roles.instructions]: '待审核',
  });
  expect(records.read(only)?.revision).toBe(1);
  await writeFile(join(p.directory, 'sync.csv'), '提纲,交付环节\n续写,定稿\n,定稿');
  const append = args.slice(0, 3);
  expect(await command(['csv', 'preview', ...append])).toMatchObject({
    approvalRequiredCount: 2,
    conflictCount: 0,
  });
  expect(
    await command([
      'csv',
      'import',
      ...append,
      '--revision',
      String(p.layout().revision),
      '--key',
      'append',
      '--skip-invalid',
    ])
  ).toMatchObject({
    committed: 1,
    skipped: [{ row: 3 }],
    skippedCells: [{ row: 2, column: '交付环节' }],
  });
});

it('reports all keyed input failures in input order with a bounded sample and writes nothing', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, roles, command } = p;
  const id = p.seed({ [roles.instructions]: '甲', [roles.status]: p.todo });
  await p.cli(['task', 'claim', table, id, '1', 'claim']);
  const args = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  const items = [
    { 提纲: '甲', 级别: '常规' },
    { 提纲: '乙' },
    { 提纲: '乙' },
    { 提纲: '' },
    { 提纲: '丙', 级别: '不存在', 交期: '错误日期' },
    { 提纲: '丁' },
  ];
  expect(await command(args, items, 1)).toMatchObject({
    committed: 0,
    failedIndex: 0,
    issuesTotal: 6,
    issuesTruncated: false,
    issues: [
      { row: 1, code: 'already_claimed', matchValue: '甲' },
      { row: 2, code: 'duplicate_match_value' },
      { row: 3, code: 'duplicate_match_value' },
      { row: 4, code: 'invalid_match_value' },
      { row: 5, column: '级别' },
      { row: 5, column: '交期' },
    ],
  });
  expect(
    await command(
      args,
      Array.from({ length: 23 }, () => ({ 提纲: '' })),
      1
    )
  ).toMatchObject({
    issuesTotal: 23,
    issuesTruncated: true,
    issues: expect.objectContaining({ length: 20 }),
  });
  expect(p.records.count({ containerId: table }).total).toBe(1);
});

it('counts user edits and required approvals past the shared preview sample limit', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { roles, command, table } = p;
  p.acceptance();
  const rows = Array.from({ length: 21 }, (_, i) => {
    const key = `外部${i + 1}`;
    p.seed({ [roles.instructions]: key, [roles.status]: p.todo, [roles.due]: '2026-01-01' });
    return { 提纲: key, 交期: '2026-01-02', 交付环节: '定稿' };
  });
  const upsert = ['write', 'upsert', table, '--key', '提纲', '--file', p.locator];
  expect(await command(upsert, rows, 1)).toMatchObject({
    committed: 0,
    issuesTotal: 21,
    issuesTruncated: true,
    approvalRequiredCount: 21,
    conflictCount: 0,
  });
  const csv = ['csv', 'preview', table, '--match', '提纲', '--file', 'conversation:/batch.csv'];
  await writeFile(
    join(p.directory, 'batch.csv'),
    ['提纲,交期', ...rows.map(r => `${r.提纲},${r.交期}`)].join('\n')
  );
  const summary = {
    matchedCount: 21,
    changedCount: 21,
    userOverwritesTotal: 21,
    userOverwritesTruncated: true,
    userOverwrites: rows.slice(0, 20).map(r => ({ matchValue: r.提纲, column: '交期' })),
  };
  expect(await command(csv)).toMatchObject(summary);
  expect(
    await command(
      upsert,
      rows.map(({ 提纲, 交期 }) => ({ 提纲, 交期 }))
    )
  ).toMatchObject(summary);
});

it('没有验收列时，所有 Agent 写入入口也不能替用户通过待审核任务，CSV 可只跳过受保护格', async ({ onTestFinished }) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, command, locator, roles } = p;
  const row = p.seed({ [roles.instructions]: '待校稿', [roles.status]: p.review });
  const refused = { code: 'approval_required' };
  for (const external of [true, false]) {
    expect(await p.cli(['write', 'set', table, row, '1', roles.status, JSON.stringify(p.done)], 'editor', external)).toMatchObject(refused);
  }
  expect(await command(['write', 'batch', table, '--file', locator], [
    { op: 'set', rowId: row, revision: 1, cells: { 交付环节: '定稿' } },
  ], 1)).toMatchObject(refused);
  expect(await command(['write', 'set-column', table, '交付环节', '--file', locator], {
    rows: [{ rowId: row, expectedVersion: 1 }], value: '定稿',
  }, 1)).toMatchObject(refused);
  expect(await command(['write', 'upsert', table, '--key', '提纲', '--file', locator], {
    提纲: '待校稿', 交付环节: '定稿',
  }, 1)).toMatchObject(refused);
  await writeFile(join(p.directory, 'updates.csv'), '提纲,交付环节,交期\n待校稿,定稿,2026-12-23');
  const args = [table, '--file', 'conversation:/updates.csv', '--match', '提纲'];
  expect(await command(['csv', 'preview', ...args])).toMatchObject({ approvalRequiredCount: 1, issues: [refused] });
  const load = ['csv', 'import', ...args, '--key', 'sync-review', '--revision', String(p.layout().revision)];
  expect(await command(load, undefined, 1)).toMatchObject(refused);
  expect(await command([...load, '--skip-invalid'])).toMatchObject({ skippedCells: [refused] });
  expect(p.records.read(row)?.values).toMatchObject({ [roles.status]: p.review, [roles.due]: '2026-12-23' });
  expect(p.ui({ table, rowId: row, revision: 2, key: 'review', action: 'approve' })).toMatchObject({ ok: true });
  expect(p.records.read(row)?.values[roles.status]).toBe(p.done);
});
