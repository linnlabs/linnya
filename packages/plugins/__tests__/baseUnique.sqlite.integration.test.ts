import { manageProjectTrash } from 'src/app-hosts/linnya/application/project-trash/orchestration/manageProjectTrash';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { z } from 'zod';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { baseWorkspace } from './fixtures/baseProject';
import { attachProjectCli } from './fixtures/baseCli';
import { readLayout, readStoredContent } from '../base/src/backend/features/baseDocument/content';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { editGridRows } from '../base/src/backend/features/gridOperations/rowEdits';
import {
  chunkReceiptSchema,
  rowBatchSchema,
  rowEditSchema,
} from '../base/src/shared/features/gridOperations/messages';
import { pasteCells, pasteCellChunks } from '../base/src/backend/features/gridOperations/paste';
import { setColumnValues } from '../base/src/backend/features/gridOperations/setColumnValues';
import { changeResult } from '../base/src/shared/features/columnManagement/changeResult';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

async function inventory() {
  const p = await attachProjectCli(await baseWorkspace());
  const { command, db, projectId, tableId: table, locator } = p;
  const runtime = createBaseRows()(db, projectId);
  const revision = () => readLayout(db, table).revision;
  const field = async (name: string, type: BaseColumnTypeId) =>
    z.object({ columnId: z.string() }).parse(
      await command(['structure', 'column-add', table, String(revision()), '--file', locator], {
        name,
        type,
      })
    ).columnId;
  const add = async (cells: object) =>
    z
      .object({ receipts: z.array(z.object({ id: z.string() })) })
      .parse(await command(['write', 'add', table, '--file', locator], cells)).receipts[0].id;
  const unique = (columnId: string, mode = 'on', exit = 0) =>
    command(
      ['structure', 'column-unique', table, columnId, String(revision()), mode],
      undefined,
      exit
    );
  const retype = (columnId: string, type: BaseColumnTypeId) => {
    const target = { containerId: table, columnId, type };
    const preview = previewColumnType(db, projectId, target);
    assert(preview.ok);
    return changeColumn(db, projectId, {
      ...target,
      kind: 'confirm',
      expectedLayoutRevision: revision(),
      confirmation: preview.result,
    });
  };
  return { ...p, table, runtime, revision, field, add, unique, retype };
}

it('rejects existing duplicates, protects locked settings and names the conflicting record on write and restore', async ({
  onTestFinished,
}) => {
  const p = await inventory();
  onTestFinished(p.close);
  const { table, field, add, unique, command, db, projectId, runtime, revision } = p;
  const title = await field('品名', 'text');
  const code = await field('货号', 'text');
  const first = await add({ 品名: '纸张', 货号: ' Ａ01 ' });
  const second = await add({ 品名: '铅笔', 货号: 'A01' });
  const original = revision();
  expect(changeResult.parse(await unique(code, 'on', 1))).toMatchObject({
    code: 'duplicate_values',
    duplicates: { count: 1, samples: [{ value: 'A01', rowId: second, conflictId: first }] },
  });
  expect(revision()).toBe(original);
  await command(['write', 'set', table, second, '1', code, '"a01"']);
  await unique(code);
  expect(await command(['read', 'structure', table])).toMatchObject({
    columns: [{ columnId: title }, { columnId: code, unique: true }],
  });
  expect(JSON.stringify(readStoredContent(p.hookDb, table))).not.toContain('"unique"');
  const request = {
    containerId: table,
    rowId: second,
    expectedVersion: 2,
    columnId: code,
    value: 'A01',
  };
  expect(await runtime.source.writeCell(request)).toMatchObject({
    ok: false,
    code: 'unique_conflict',
    message: expect.stringContaining('纸张'),
    // 界面据此按语言写说明，并打开占用这个值的记录。
    conflict: { rowId: first, title: '纸张' },
  });
  const cliConflict = await command(['write', 'set', table, second, '2', code, '"A01"'], undefined, 1);
  expect(cliConflict).toMatchObject({
    code: 'unique_conflict',
    failure: { fieldId: code, conflictId: first },
    message: expect.stringContaining(first),
  });
  // 命令行输出保持原样，不附带界面用的结构化冲突字段。
  expect(cliConflict).not.toHaveProperty('conflict');
  const cells = [{ rowId: second, columnId: code, expectedVersion: 2, value: 'A01' }];
  expect(pasteCells(db, runtime, table, cells)).toMatchObject({
    ok: false,
    code: 'unique_conflict',
    conflict: { rowId: first, title: '纸张' },
  });
  expect(chunkReceiptSchema.parse(await pasteCellChunks(runtime, table, cells))).toMatchObject({
    ok: false,
    code: 'unique_conflict',
    conflict: { rowId: first, title: '纸张' },
  });
  expect(
    await setColumnValues(
      runtime,
      {
        containerId: table,
        columnId: code,
        rows: [{ rowId: second, expectedVersion: 2 }],
        value: 'A01',
      },
      { kind: 'renderer' }
    )
  ).toMatchObject({
    ok: false,
    code: 'unique_conflict',
    conflict: { rowId: first, title: '纸张' },
  });
  expect(
    rowEditSchema.parse(
      editGridRows(db, runtime, {
        op: 'addRow',
        request: { containerId: table, afterRowId: null, cells: { [code]: 'A01' } },
      })
    )
  ).toMatchObject({
    ok: false,
    code: 'unique_conflict',
    conflict: { rowId: first, title: '纸张' },
  });
  expect(runtime.access.records.read(second)?.values[code]).toBe('a01');
  const copy = z
    .object({ rowId: z.string() })
    .parse(await command(['write', 'duplicate', table, first, '1']));
  expect(runtime.access.records.read(copy.rowId)?.values).toEqual({ [title]: '纸张' });
  await command(['write', 'delete', table, first, '1']);
  const replacement = await add({ 品名: '信纸', 货号: 'A01' });
  expect(await command(['write', 'restore', table, first, '2'], undefined, 1)).toMatchObject({
    code: 'unique_conflict',
    failure: { conflictId: replacement },
    message: expect.stringContaining('信纸'),
  });
  expect(
    await manageProjectTrash(db, {
      action: 'restore',
      projectId,
      item: { kind: 'record', id: first },
    })
  ).toMatchObject({ kind: 'unique_conflict', conflictId: replacement, fieldId: code });
  expect(
    rowBatchSchema.parse(
      editGridRows(db, runtime, {
        op: 'restoreRows',
        request: { containerId: table, rows: [{ rowId: first, expectedVersion: 2 }] },
      })
    )
  ).toMatchObject({
    code: 'unique_conflict',
    conflict: { rowId: replacement, title: '信纸' },
    conflicts: [{ rowId: first, columnId: code }],
  });
  expect(
    rowEditSchema.parse(
      editGridRows(db, runtime, {
        op: 'restoreRow',
        request: { containerId: table, rowId: first, expectedVersion: 2 },
      })
    )
  ).toMatchObject({
    code: 'unique_conflict',
    conflict: { rowId: replacement, title: '信纸' },
  });
  expect(runtime.access.records.read(first)?.inTrash).toBe(true);
  expect(
    changeColumn(db, projectId, {
      kind: 'agentAccess',
      containerId: table,
      columnId: code,
      agentEditable: false,
      expectedLayoutRevision: revision(),
    })
  ).toMatchObject({ ok: true });
  expect(await unique(code, 'off', 1)).toMatchObject({ code: 'agent_edit_disabled' });
  expect(
    changeColumn(db, projectId, {
      kind: 'unique',
      containerId: table,
      columnId: code,
      unique: false,
      expectedLayoutRevision: revision(),
    })
  ).toMatchObject({ ok: true });
  await command(['write', 'restore', table, first, '2']);
});

it('rolls back a paste and a multi-part write and reports both sides of an internal collision', async ({
  onTestFinished,
}) => {
  const p = await inventory();
  onTestFinished(p.close);
  const { table, field, add, unique, command, locator, db, runtime } = p;
  const code = await field('编号', 'number');
  await unique(code);
  const ids = [await add({ 编号: 1 }), await add({ 编号: 2 }), await add({ 编号: 3 })];
  const cells = ids.map((rowId, i) => ({
    rowId,
    columnId: code,
    expectedVersion: 1,
    value: i ? 0 : 4,
  }));
  expect(pasteCells(db, runtime, table, cells)).toMatchObject({
    code: 'unique_conflict',
    cells: [{ code: 'rolled_back' }, { code: 'unique_conflict' }, { code: 'unique_conflict' }],
  });
  expect(chunkReceiptSchema.parse(await pasteCellChunks(runtime, table, cells))).toMatchObject({
    code: 'unique_conflict',
    committedRows: 0,
    conflicts: [
      { rowId: ids[1], columnId: code },
      { rowId: ids[2], columnId: code },
    ],
  });
  expect(runtime.access.records.read(ids[0])?.values[code]).toBe(1);
  const items = Array.from({ length: 501 }, (_, index) => ({
    op: 'add',
    cells: { 编号: 4 + (index % 500) },
  }));
  expect(await command(['write', 'batch', table, '--file', locator], items, 1)).toMatchObject({
    code: 'unique_conflict',
    committed: 0,
    failedIndex: 500,
    conflicts: [
      { index: 0, fieldId: code },
      { index: 500, fieldId: code },
    ],
  });
  expect(runtime.access.records.count({ containerId: table }).total).toBe(3);
});

it('uses one comparison for indexed matches, CSV preview, skipped source rows and date-time instants', async ({
  onTestFinished,
}) => {
  const p = await inventory();
  onTestFinished(p.close);
  const { table, field, add, unique, command, locator, directory, revision, runtime } = p;
  const email = await field('邮箱', 'email'),
    time = await field('时刻', 'datetime');
  await unique(email);
  await unique(time);
  const row = await add({ 邮箱: 'Foo@a.co', 时刻: '2026-05-01T08:00:00+08:00' });
  const upsert = ['write', 'upsert', table, '--key', '邮箱', '--file', locator];
  expect(await command(upsert, { 邮箱: ' ｆｏｏ@A.CO ' })).toMatchObject({
    updatedCount: 1,
    receipts: [{ id: row }],
  });
  expect(await command(upsert, [{ 邮箱: 'Foo@a.co' }, { 邮箱: 'FOO@a.co' }], 1)).toMatchObject({
    code: 'duplicate_match_value',
  });
  expect(
    await command(['write', 'add', table, '--file', locator], { 时刻: '2026-05-01T00:00:00Z' }, 1)
  ).toMatchObject({ code: 'unique_conflict' });
  const args = [table, '--file', 'conversation:/events.csv'];
  await writeFile(
    join(directory, 'events.csv'),
    '邮箱,时刻\nFOO@a.co,2026-05-01T00:00:00Z\nx@a.co,\nX@a.co,\ny@a.co,\n,\n,'
  );
  expect(await command(['csv', 'preview', ...args])).toMatchObject({
    createdCount: 3,
    conflictCount: 3,
    issues: [{ row: 2 }, { row: 2 }, { row: 3 }, { row: 4 }],
  });
  const load = ['csv', 'import', ...args, '--revision', String(revision()), '--key', 'events'];
  expect(await command(load, undefined, 1)).toMatchObject({
    code: 'unique_conflict',
    result: { committed: 0 },
  });
  expect(await command([...load, '--skip-invalid'])).toMatchObject({
    committed: 3,
    skipped: [{ row: 2 }, { row: 3 }, { row: 4 }],
  });
  await writeFile(join(directory, 'events.csv'), '邮箱,时刻\nFoO@a.co,2026-05-02T00:00:00Z');
  expect(await command(['csv', 'preview', ...args, '--match', '邮箱'])).toMatchObject({
    updatedCount: 1,
    conflictCount: 0,
  });
  expect(
    await command([
      'csv',
      'import',
      ...args,
      '--match',
      '邮箱',
      '--revision',
      String(revision()),
      '--key',
      'matched',
    ])
  ).toMatchObject({ updatedCount: 1 });
  expect(runtime.access.records.read(row)?.values[time]).toBe('2026-05-02T00:00:00Z');
});

it('revalidates type conversion and undo, and copies independent rules and keys with the document', async ({
  onTestFinished,
}) => {
  const p = await inventory();
  onTestFinished(p.close);
  const { table, field, add, unique, retype, db, projectId, context, revision, runtime } = p;
  const code = await field('编号', 'text');
  await unique(code);
  const first = await add({ 编号: '01' }),
    second = await add({ 编号: '1' });
  expect(retype(code, 'number')).toMatchObject({ code: 'duplicate_values' });
  expect(runtime.access.records.read(first)?.values[code]).toBe('01');
  await p.command(['write', 'set', table, second, '1', code, '"2"']);
  const changed = retype(code, 'number');
  assert(changed.ok && changed.result.changeId);
  expect(retype(code, 'currency')).toMatchObject({ code: 'unique_unsupported' });
  const { nodeId: copy } = await duplicateWorkspaceDocument({
    workspace: context.workspaceService,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db, ...context }),
    nodeId: table,
  });
  const copied = readLayout(db, copy).columns[0];
  expect(copied.unique).toBe(true);
  expect(
    runtime.access.records.write({
      kind: 'create',
      containerId: copy,
      positionKey: 'x',
      expectedRevision: 0,
      cells: { [copied.columnId]: { value: 1 } },
    })
  ).toMatchObject({ kind: 'unique_conflict' });
  expect(
    changeColumn(db, projectId, {
      kind: 'undo',
      containerId: table,
      changeId: changed.result.changeId,
      expectedLayoutRevision: revision(),
    })
  ).toMatchObject({ ok: true });
  expect(runtime.access.records.read(first)?.values[code]).toBe('01');
  expect(
    await p.command(['write', 'add', table, '--file', p.locator], { 编号: '０１' }, 1)
  ).toMatchObject({ code: 'unique_conflict' });
  await unique(code, 'off');
  expect(readLayout(db, copy).columns[0].unique).toBe(true);
});

it('rechecks case folding when switching text and email in either direction, including undo', async ({
  onTestFinished,
}) => {
  const p = await inventory();
  onTestFinished(p.close);
  const { add, unique, retype, field, db, projectId, revision, table, command } = p;
  const contact = await field('联系方式', 'email');
  await unique(contact);
  await add({ 联系方式: 'First@x.co' });
  const changed = retype(contact, 'text');
  assert(changed.ok && changed.result.changeId);
  const second = await add({ 联系方式: 'first@x.co' });
  const undo = {
    kind: 'undo' as const,
    containerId: table,
    changeId: changed.result.changeId,
    expectedLayoutRevision: revision(),
  };
  expect(changeColumn(db, projectId, undo)).toMatchObject({ code: 'duplicate_values' });
  expect(retype(contact, 'email')).toMatchObject({ code: 'duplicate_values' });
  await command(['write', 'delete', table, second, '1']);
  expect(changeColumn(db, projectId, undo)).toMatchObject({ ok: true });
  expect(await command(['write', 'restore', table, second, '2'], undefined, 1)).toMatchObject({
    code: 'unique_conflict',
  });
});
