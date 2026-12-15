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
  expect(await command(upsert, { 提纲: '001', 交付环节: '校稿' }, 1)).toMatchObject({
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
  expect(await command(upsert, { 提纲: '1', 级别: '紧急' }, 1)).toMatchObject({
    code: 'agent_edit_disabled',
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
  expect(result).toMatchObject({
    ...counts,
    committed: 2,
    created: [{ row: 3 }],
    skipped: [{ row: 4 }, { row: 5 }, { row: 6 }, { row: 7 }],
  });
  expect(await command([...load, '--skip-invalid'])).toMatchObject({ ...counts, committed: 2 });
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
  expect(await command(batch, [done, { op: 'add', cells: { 交付环节: '定稿' } }], 1)).toMatchObject(
    { code: 'not_todo', committed: 0 }
  );
  await command(batch, [done]);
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
