import { adaptPluginMigrationDatabase } from 'src/features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { agentReviewRecordsMigration } from '../base/src/backend/features/agentReview';
import { createAgentChangeRecorder } from '../base/src/backend/features/agentReview/orchestration/recordAgentChanges';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import * as push from '@plugin/backend/pluginRendererPush';
import { withActionActor } from 'src/domains/action-ledger';
import { baseWorkspace } from './fixtures/baseProject';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { handleAgentReview } from '../base/src/backend/adapters/agentReviewIpc';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import type { BaseRowQuery } from '../base/src/shared/definitions/rowWindow';
import { baseAgentGroupSummariesSchema, baseAgentRecordsSchema, baseAgentReviewPageSchema } from '../base/src/shared/features/agentReview/messages';

it('orders a set of review records using the view filter and displayed group order', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const { db, tableId: containerId, projectId } = p;
  const source = createBaseRows()(db, projectId).source;
  const port = createSemanticRecordPort(p.hookDb, projectId);
  const rankField = changeColumn(db, projectId, {
    kind: 'create',
    containerId,
    expectedLayoutRevision: readLayout(db, containerId).revision,
    name: '优先级',
    type: 'number',
    viewId: null,
  });
  assert(rankField.ok);
  const groupField = changeColumn(db, projectId, {
    kind: 'create',
    containerId,
    expectedLayoutRevision: rankField.result.revision,
    name: '标签',
    type: 'multi_select',
    viewId: null,
    options: [{ name: '已提交' }, { name: '待补充' }],
  });
  assert(groupField.ok);
  const rank = rankField.result.columnId,
    tag = groupField.result.columnId;
  const options = readLayout(db, containerId).columns.find(
    column => column.columnId === tag
  )?.options;
  assert(options?.length === 2);
  const [submitted, pending] = options.map(option => option.id);
  const seeded = port.writeBatch(
    [
      { tags: [submitted, pending], number: 20 },
      { tags: [pending], number: 40 },
      { tags: [submitted], number: 10 },
      { tags: [submitted], number: 80 },
    ].map(({ tags, number }, index) => ({
      kind: 'create',
      containerId,
      expectedRevision: 0,
      positionKey: `row${index}`,
      cells: { [rank]: { value: number }, [tag]: { value: tags } },
    }))
  );
  assert(seeded.kind === 'written');
  const [shared, inPending, inSubmitted, filtered] = seeded.receipts.map(receipt => receipt.id);
  const input: BaseRowQuery = {
    containerId,
    sorts: [{ columnId: rank, direction: 'desc' }],
    filter: { kind: 'all', terms: [{ kind: 'lt', fieldId: rank, value: 50 }] },
  };
  const requested = [filtered, inSubmitted, inPending, shared];
  expect(source.orderRows(input, requested, { columnId: tag, keys: [pending, submitted] })).toEqual(
    [inPending, shared, inSubmitted]
  );
  expect(source.orderRows(input, requested, { columnId: tag, keys: [submitted] })).toEqual([
    shared,
    inSubmitted,
  ]);
  expect(
    source.orderRows({ ...input, sorts: [{ columnId: rank, direction: 'asc' }] }, requested)
  ).toEqual([inSubmitted, shared, inPending]);
});

it('reviews actual Agent changes by conversation and executor across committed runs', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const dir = await mkdtemp(join(tmpdir(), 'base-agent-review-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const notify = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
  onTestFinished(() => notify.mockRestore());
  const { db, tableId: table, projectId, context, plugin } = p;
  const port = createSemanticRecordPort(p.hookDb, projectId);
  const [title, notes, date] = ['标题', '备注', '期限'].map(name => {
    const result = changeColumn(db, projectId, {
      kind: 'create',
      containerId: table,
      expectedLayoutRevision: readLayout(db, table).revision,
      viewId: null,
      name,
      type: 'text',
    });
    assert(result.ok, JSON.stringify(result));
    return result.result.columnId;
  });
  const seed = port.writeBatch(
    Array.from({ length: 13 }, (_, index) => ({
      kind: 'create',
      containerId: table,
      positionKey: `${index}`.padStart(3, '0'),
      expectedRevision: 0,
      cells: { [title]: { value: `记录 ${index + 1}` }, [notes]: { value: '原始备注' } },
    }))
  );
  assert(seed.kind === 'written');
  const initial = seed.receipts;
  const request = (value: object) =>
    handleAgentReview({ getServices: () => context }, undefined, { containerId: table, ...value });
  const groups = () => baseAgentGroupSummariesSchema.parse(request({ op: 'list' })).map(group => ({
    ...group, records: baseAgentReviewPageSchema.parse(request({ op: 'page', groupId: group.id, offset: 0 })).records,
  }));
  expect(groups()).toEqual([]);

  async function command(
    argv: string[],
    conversationId: string,
    runId: string,
    input?: unknown,
    executor?: string
  ) {
    const filename = join(dir, 'batch.json');
    const contents = input === undefined ? '' : JSON.stringify(input);
    if (input !== undefined) await writeFile(filename, contents);
    const prepared = plugin.pluginCli?.prepare({
      argv,
      invocationId: runId,
      conversationRoot: dir,
    });
    assert(prepared?.status === 'ready');
    const run = {
      kind: 'run' as const,
      runId,
      rootRunId: runId,
      parentRunId: null,
      toolCallId: null,
      conversationId,
    };
    const receipt = await withActionActor(executor ? { kind: 'external', run } : run, () =>
      prepared.plan.execute({
        hostContext: context,
        projectId,
        conversationId,
        agentRunId: runId,
        ...(executor ? { externalSender: { entry: 'linnya_cli', name: executor } } : {}),
        signal: new AbortController().signal,
        stageConversationFile: async () => ({
          file: { path: filename, name: 'batch.json', size: Buffer.byteLength(contents) },
          acceptFile() {},
        }),
      })
    );
    return z
      .object({ ok: z.boolean(), code: z.string().optional(), result: z.unknown().optional() })
      .parse(JSON.parse(receipt.stdout));
  }
  const batch = ['write', 'batch', table, '--file', 'conversation:/batch.json'];
  const changes = initial.slice(0, 12).map(row => ({
    op: 'set',
    rowId: row.id,
    revision: row.revision,
    cells: { [title]: '新标题', [notes]: '新备注', [date]: '明天' },
  }));
  expect((await command(batch, '计划', 'run-first', changes)).ok).toBe(true);
  const [first] = groups();
  expect(first.records).toHaveLength(12);
  expect(first.records.flatMap(row => row.cells)).toHaveLength(36);
  expect(first.records.every(row => row.kind === 'updated')).toBe(true);
  const [record] = first.records;
  const viewRow = { op: 'view', groupId: first.id, rowId: record.rowId, version: first.version };
  expect(request({ ...viewRow, columnId: notes })).toBe(true);
  expect(
    groups()[0]
      .records[0].cells.filter(cell => cell.viewed)
      .map(cell => cell.columnId)
  ).toEqual([notes]);
  request(viewRow);
  expect(groups()[0].records.find(row => row.rowId === record.rowId)!.cells.every(cell => cell.viewed)).toBe(true);

  function set(rowId: string, value: string | null, columnId = notes) {
    const row = port.read(rowId);
    assert(row);
    return ['write', 'set', table, rowId, String(row.revision), columnId, JSON.stringify(value)];
  }
  expect((await command(set(record.rowId, '新备注'), '计划', 'run-noop')).ok).toBe(true);
  expect(groups()[0].runIds).toEqual(['run-first']);
  expect((await command(set(record.rowId, null), '计划', 'run-second')).ok).toBe(true);
  expect(groups()[0]).toMatchObject({ id: first.id, runIds: ['run-first', 'run-second'] });
  expect(groups()[0].records.find(row => row.rowId === record.rowId)!.cells.find(cell => cell.columnId === notes)?.viewed).toBe(false);
  request(viewRow);
  expect(groups()[0].records.find(row => row.rowId === record.rowId)!.cells.find(cell => cell.columnId === notes)?.viewed).toBe(false);
  expect(request({ op: 'finish', groupId: first.id, version: first.version })).toBe(false);

  const userRow = initial[12];
  expect(
    port.write({
      kind: 'set',
      id: userRow.id,
      expectedRevision: userRow.revision,
      cells: { [notes]: { value: '人工备注' } },
    }).kind
  ).toBe('written');
  expect(groups()[0].records).toHaveLength(12);
  expect((await command(set(userRow.id, '另一对话'), '其他对话', 'run-other')).ok).toBe(true);
  expect(
    (
      await command(
        set(userRow.id, '外部执行者'),
        '其他对话',
        'run-external',
        undefined,
        '整理助手'
      )
    ).ok
  ).toBe(true);
  expect(groups()).toHaveLength(3);
  expect(
    groups()
      .filter(group => group.conversationId === '其他对话')
      .map(group => group.executor?.name)
  ).toEqual(['整理助手', undefined]);

  const revision = port.read(record.rowId)?.revision;
  assert(revision !== undefined);
  const rejected = await command(batch, '计划', 'run-rejected', [
    { op: 'set', rowId: record.rowId, revision, cells: { [notes]: '应回滚' } },
    { op: 'delete', rowId: userRow.id, revision: 0 },
  ]);
  expect(rejected.ok).toBe(false);
  expect(port.read(record.rowId)?.values[notes]).toBeUndefined();
  expect(groups().find(group => group.id === first.id)?.runIds).toEqual([
    'run-first',
    'run-second',
  ]);

  const addition = await command(batch, '计划', 'run-add', [
    { op: 'add', cells: { [title]: '新增条目', [notes]: '初始备注' } },
  ]);
  assert(addition.ok);
  const addedRow = z
    .object({ receipts: z.tuple([z.object({ id: z.string(), revision: z.int() })]) })
    .parse(addition.result).receipts[0];
  expect(
    (await command(['write', 'delete', table, record.rowId, `${revision}`], '计划', 'run-trash')).ok
  ).toBe(true);
  const current = groups().find(group => group.id === first.id);
  assert(current);
  expect(current.records.find(row => row.rowId === addedRow.id)).toMatchObject({
    kind: 'added',
    cells: [],
    title: '新增条目',
  });
  expect(current.records.find(row => row.rowId === record.rowId)).toMatchObject({
    kind: 'deleted',
    cells: [],
    title: '新标题',
  });
  expect(current.records.flatMap(row => row.cells)).toHaveLength(33);
  expect(request({ op: 'finish', groupId: first.id, version: current.version })).toBe(true);
  expect(groups()).toHaveLength(2);
  expect(groups().some(group => group.id === first.id)).toBe(false);
  expect(notify).toHaveBeenCalledWith('base', 'base:agent-review-changed', { containerId: table });
  expect((await command(set(userRow.id, '完成后又写入'), '计划', 'run-reopened')).ok).toBe(true);
  expect(groups().find(group => group.conversationId === '计划')).toMatchObject({
    runIds: ['run-reopened'],
  });
  expect(groups().find(group => group.conversationId === '计划')?.id).not.toBe(first.id);
});

it('keeps 10,000 review records in bounded pages with a lightweight group summary', async ({ onTestFinished }) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const notify = vi.spyOn(push, 'broadcastRendererPluginMessage').mockImplementation(() => {});
  onTestFinished(() => notify.mockRestore());
  const recorder = createAgentChangeRecorder({
    hostContext: p.context, projectId: p.projectId, conversationId: 'batch', agentRunId: 'batch-run',
    signal: new AbortController().signal,
  });
  assert(recorder);
  for (let batch = 0; batch < 200; batch++) {
    const payload = Array.from({ length: 50 }, (_, i) => ({
      rowId: String(batch * 50 + i).padStart(5, '0'), kind: 'updated' as const,
      cells: [{ columnId: 'test', writtenAt: 1, label: '试验列' }],
    }));
    createWorkspaceWriteTransaction(p.db, () => recorder(p.db, p.tableId, payload, batch + 1))();
  }
  const request = (message: object) => handleAgentReview({ getServices: () => p.context }, {}, { containerId: p.tableId, ...message });
  const [group] = baseAgentGroupSummariesSchema.parse(request({ op: 'list' }));
  expect(group.counts).toEqual({ added: 0, updated: 10000, deleted: 0, cells: 10000 });
  expect(request({ op: 'list' })).not.toEqual([expect.objectContaining({ records: expect.any(Array) })]);
  expect(baseAgentReviewPageSchema.parse(request({ op: 'page', groupId: group.id, offset: 9800 })).records).toHaveLength(200);
  expect(request({ op: 'view', groupId: group.id, rowId: '09999', columnId: 'test', version: group.version })).toBe(true);
  expect(baseAgentRecordsSchema.parse(request({ op: 'rows', groupId: group.id, rowIds: ['09999'] })))
    .toMatchObject([{ rowId: '09999', cells: [{ viewed: true }] }]);
});

it('preserves old review groups, counts, and viewed cells through the split-table migration', async ({ onTestFinished }) => {
  const p = await baseWorkspace(':memory:', 9);
  onTestFinished(p.close);
  const group = {
    id: 'old-group', conversationId: 'old-conv', runIds: ['old-run'], lastWriteAt: 1, version: 2,
    records: [{ rowId: 'old-row', kind: 'updated', viewed: false, version: 2,
      cells: [{ columnId: 'old-column', viewed: true, version: 2, writtenAt: 1 }] }],
  };
  p.db.prepare('INSERT INTO base_agent_review_groups VALUES (?,?,?,?)')
    .run(p.tableId, group.id, 'old-source', JSON.stringify(group));
  createWorkspaceWriteTransaction(p.db, () => agentReviewRecordsMigration.up(adaptPluginMigrationDatabase(p.db)))();
  const request = (message: object) =>
    handleAgentReview({ getServices: () => p.context }, {}, { containerId: p.tableId, ...message });
  expect(baseAgentGroupSummariesSchema.parse(request({ op: 'list' }))).toMatchObject([
    { id: 'old-group', version: 2, counts: { added: 0, updated: 1, deleted: 0, cells: 1 } },
  ]);
  expect(baseAgentReviewPageSchema.parse(request({ op: 'page', groupId: group.id, offset: 0 })).records)
    .toEqual(group.records);
});
