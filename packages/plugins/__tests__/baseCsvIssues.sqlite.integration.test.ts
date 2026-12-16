import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { csvIpc } from '../base/src/backend/adapters/csvIpc';
import {
  csvImportResult,
  csvPreview,
  csvTransferStatus,
} from '../base/src/shared/features/csv/messages';
import { attachProjectCli } from './fixtures/baseCli';
import { taskTable } from './fixtures/baseTaskTable';

it('keeps mapped values and all matching titles through desktop preview, import and replay', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, event, table, roles } = p;
  const jobs = csvIpc(p.rowsFor);
  onTestFinished(() => jobs.close());
  const column = changeColumn(db, p.projectId, {
    kind: 'create',
    containerId: table,
    expectedLayoutRevision: p.layout().revision,
    name: '编号',
    type: 'text',
    viewId: null,
  });
  if (!column.ok) throw new Error(column.message);
  const field = column.result.columnId;
  const rows = ['甲', '乙'].map(key => p.seed({ [field]: key, [roles.due]: '2026-01-01' }));
  const source = {
    containerId: table,
    text: '键,交期\n,2026-02-01\n甲,2026-01-02\n甲,2026-02-02\n乙,2026-03-03\n重复,2026-04-04',
    fields: { 键: field },
    match: field,
  };
  // 不能拿键值或记录 ID 填充空标题。
  const first = p.seed({ [field]: '重复', [roles.instructions]: '初稿' });
  const second = p.seed({ [field]: '重复' });
  const references = [
    { rowId: first, title: '初稿' },
    { rowId: second, title: null },
  ];
  const preview = csvPreview.parse(await jobs.handle(db, event, { ...source, op: 'preview' }));
  const problems = [
    { row: 2, column: '键', value: '', code: 'invalid_match_value' },
    { row: 3, column: '键', value: '甲', line: 4, code: 'duplicate_match_value' },
    { row: 4, column: '键', value: '甲', line: 3, code: 'duplicate_match_value' },
    {
      row: 6,
      column: '键',
      value: '重复',
      code: 'ambiguous_match',
      records: expect.arrayContaining(references),
    },
  ];
  expect(preview).toMatchObject({ issues: problems, conflictCount: 4, matchedCount: 1 });
  expect(preview.issues[3].reason).toContain(second);
  const key = 'mapped';
  const job = (op: string) => jobs.handle(db, event, { containerId: table, op, key });
  for (let attempt = 0; attempt < 2; attempt++) {
    await jobs.handle(db, event, {
      ...source,
      op: 'import',
      createColumns: [],
      key,
      expectedRevision: preview.revision,
      skipInvalidRows: true,
    });
    await vi.waitFor(async () => {
      const status = csvTransferStatus.parse(await job('status'));
      expect(status).toMatchObject({
        state: 'finished',
        result: { committed: 1, skipped: problems },
      });
    });
    await job('release');
  }
  expect(p.records.read(rows[0])?.values[roles.due]).toBe('2026-01-01');
  expect(p.records.read(rows[1])?.values[roles.due]).toBe('2026-03-03');
});

it('preserves the reason for a protected status and requires confirmation to end a claim', async ({
  onTestFinished,
}) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, table, projectId, roles } = p;
  const runtime = p.rowsFor(db, projectId);
  const rowId = p.seed({ [roles.instructions]: '稿件甲', [roles.status]: p.todo });
  expect(
    await p.cli(['task', 'claim', table, rowId, '1', 'start'], 'editor', false, 'child')
  ).toMatchObject({ ok: true });
  const request = {
    containerId: table,
    text: '提纲,交付环节\n稿件甲,排队',
    match: '提纲',
    key: 'protected',
    expectedRevision: p.layout().revision,
    createColumns: [],
    skipInvalidRows: true,
  };
  const problem = {
    row: 2,
    value: '排队',
    column: '交付环节',
    matchValue: '稿件甲',
    records: [{ rowId, title: '稿件甲' }],
  };
  const preview = (conversationId?: string, text = request.text) =>
    csvPreview.parse(
      previewCsv(
        db,
        projectId,
        runtime,
        table,
        text,
        request,
        conversationId ? { db, project: projectId, conversationId } : undefined
      )
    );
  const clear = p.seed({ [roles.instructions]: '稿件乙', [roles.status]: p.todo });
  expect(preview('editor', '提纲,交付环节\n稿件乙,').issues).toMatchObject([
    {
      row: 2,
      column: '交付环节',
      value: '',
      code: 'task_action_required',
      records: [{ rowId: clear, title: '稿件乙' }],
    },
  ]);
  expect(preview('other').issues).toMatchObject([
    {
      ...problem,
      code: 'already_claimed',
      claim: { conversationId: 'editor', at: expect.any(Number) },
    },
  ]);
  expect(preview('editor').issues).toMatchObject([{ ...problem, code: 'not_claimant' }]);
  expect(preview().issues).toMatchObject([{ ...problem, code: 'user_interface_required' }]);
  expect(await importCsv(db, projectId, runtime, request)).toMatchObject({
    committed: 0,
    skipped: [{ ...problem, code: 'user_interface_required' }],
  });
  expect(
    await importCsv(db, projectId, runtime, {
      ...request,
      key: 'due',
      text: '提纲,交期\n稿件甲,2026-12-24',
    })
  ).toMatchObject({ committed: 1, skipped: [] });
  expect(p.records.read(rowId)).toMatchObject({
    claimedByConversationId: 'editor',
    values: {
      [roles.status]: p.doing,
      [roles.due]: '2026-12-24',
    },
  });
});

it('lists occupied values and repeated file rows together without counting a skipped row twice', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, command, roles } = p;
  await command(['structure', 'column-unique', table, '提纲', String(p.layout().revision), 'on']);
  const rowId = p.seed({ [roles.instructions]: 'A01' });
  await writeFile(join(p.directory, 'items.csv'), '货号,交期\n坏行,不是日期\nＡ01,\n空白,\nA01,');
  const args = [
    table,
    '--file',
    'conversation:/items.csv',
    '--fields',
    JSON.stringify({ 货号: roles.instructions }),
  ];
  const preview = csvPreview.parse(await command(['csv', 'preview', ...args]));
  const occupied = { code: 'unique_conflict', column: '货号', records: [{ rowId, title: 'A01' }] };
  const file = { code: 'unique_conflict', column: '货号' };
  const badDate = { row: 2, code: 'invalid_cell', value: '不是日期' };
  const first = [
    { ...occupied, row: 3, value: 'Ａ01' },
    { ...file, row: 3, value: 'Ａ01', line: 5 },
  ];
  const other = [
    { ...occupied, row: 5, value: 'A01' },
    { ...file, row: 5, value: 'A01', line: 3 },
  ];
  expect(preview).toMatchObject({
    targets: expect.arrayContaining([
      expect.objectContaining({ fieldId: roles.instructions, unique: true }),
    ]),
    conflictCount: 3,
    invalidCells: 3,
    issues: [badDate, ...first, ...other],
  });
  expect(preview.issues[1].reason).toBe(
    `该值已用于“A01”（记录 ID ${rowId}），列“提纲”不允许重复。`
  );
  expect(preview.issues[4].reason).toBe('该值与第 3 行重复，此列不允许重复。');
  const load = [
    'csv',
    'import',
    ...args,
    '--skip-invalid',
    '--revision',
    String(preview.revision),
    '--key',
    'both',
  ];
  for (let i = 0; i < 2; i++) {
    const result = csvImportResult.parse(await command(load));
    expect(result).toMatchObject({
      committed: 1,
      conflictCount: 3,
      skipped: [badDate, { ...first[0], issues: first }, { ...other[0], issues: other }],
    });
    expect(result.skipped[2].reason).toBe(
      `CSV 列「货号」：${preview.issues[3].reason}；CSV 列「货号」：${preview.issues[4].reason}`
    );
  }
  expect(p.records.count({ containerId: table }).total).toBe(2);
});

it('reports both ambiguous matches and duplicate input keys for the same rows', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await taskTable());
  onTestFinished(p.close);
  const { table, command, roles } = p;
  const ids = [1, 2].map(() => p.seed({ [roles.instructions]: '重复' }));
  await writeFile(join(p.directory, 'keys.csv'), '提纲\n重复\n重复');
  const args = [table, '--file', 'conversation:/keys.csv', '--match', '提纲'];
  const issues = [2, 3].map(row => [
    { row, code: 'duplicate_match_value', line: row === 2 ? 3 : 2 },
    {
      row,
      code: 'ambiguous_match',
      records: expect.arrayContaining(ids.map(rowId => ({ rowId, title: '重复' }))),
    },
  ]);
  expect(await command(['csv', 'preview', ...args])).toMatchObject({
    conflictCount: 2,
    invalidCells: 2,
    issuesTotal: 4,
    issues: issues.flat(),
  });
  expect(
    await command([
      'csv',
      'import',
      ...args,
      '--key',
      'both-keys',
      '--revision',
      String(p.layout().revision),
      '--skip-invalid',
    ])
  ).toMatchObject({
    committed: 0,
    conflictCount: 2,
    skipped: issues.map(group => ({ issues: group })),
  });
});
