import assert from 'node:assert/strict';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as directory from '@plugin/backend/projectReadRuntime';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginCliInvocationScope } from 'src/app-hosts/linnya/application/plugin-cli-shell-bridge';
import { handleAgentReview } from '../base/src/backend/adapters/agentReviewIpc';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { importCsv, previewCsv } from '../base/src/backend/features/csv/importView';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import {
  baseAgentGroupSummariesSchema,
  baseAgentReviewPageSchema,
} from '../base/src/shared/features/agentReview/messages';
import { attachProjectCli } from './fixtures/baseCli';
import { exportCsv } from './fixtures/baseCsvExport';
import { baseWorkspace } from './fixtures/baseProject';

const receipt = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) });
const rowId = z.object({ rowId: z.string() });
const column = z.object({ columnId: z.string() });
const row = z.object({
  version: z.number(),
  cells: z.record(z.string(), z.unknown()),
  presentation: z.record(z.string(), z.object({ text: z.string() })).optional(),
});
const user = { kind: 'actor', actor: { kind: 'user', id: 'local' } };
const agent = { kind: 'actor', actor: { kind: 'agent', id: 'reviewer' } };
const outside = { kind: 'actor', actor: { kind: 'external' } };
type Actor = NonNullable<PluginCliInvocationScope['actionActor']>;

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** 三种来源各走自己的正式入口：界面写格、应用内 Agent 命令、外部命令行。 */
async function systemColumns() {
  const p = await attachProjectCli(await baseWorkspace());
  const { db, projectId, tableId, locator } = p;
  // 名册读全局库服务，离线用例没有接上。
  vi.spyOn(directory, 'listProjectAgents').mockReturnValue([{ id: 'reviewer', displayName: '审稿助手', assignable: true }]);
  db.prepare('INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES(?,?,1,1)')
    .run('base-test', projectId);
  db.prepare("INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id) VALUES(?,?,'agent','running',1,?)")
    .run('agent-run', 'base-test', 'reviewer');
  const run = {
    kind: 'run', runId: 'agent-run', rootRunId: 'agent-run', parentRunId: null,
    conversationId: 'base-test', toolCallId: null,
  } as const;
  const actors: Record<'agent' | 'external', Actor> = { agent: run, external: { kind: 'external', run } };
  const start = Date.UTC(2026, 0, 5, 9);
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  const command = (who: 'agent' | 'external', argv: string[], input?: unknown, exitCode = 0) =>
    p.command(argv, input, exitCode, false, actors[who]);
  const revision = () => String(readLayout(db, tableId).revision);
  const readRow = async (id: string) => row.parse(await p.command(['read', 'row', tableId, id]));
  const { source } = createBaseRows()(db, projectId);
  return {
    ...p,
    command,
    revision,
    readRow,
    source,
    minute(value: number) {
      vi.setSystemTime(start + value * 60_000);
      return new Date(start + value * 60_000).toISOString();
    },
    addColumn: async (spec: object) =>
      column.parse(await command('agent', ['structure', 'column-add', tableId, revision(), '--file', locator], spec)).columnId,
    addRow: async (cells: object, who: 'agent' | 'external' = 'agent') =>
      receipt.parse(await command(who, ['write', 'add', tableId, '--file', locator], cells)).receipts[0].id,
    async set(who: 'user' | 'agent' | 'external', id: string, columnId: string, value: string) {
      const { version } = await readRow(id);
      if (who !== 'user')
        return void (await command(who, ['write', 'set', tableId, id, String(version), columnId, JSON.stringify(value)]));
      expect(await source.writeCell({ containerId: tableId, rowId: id, columnId, expectedVersion: version, value })).toMatchObject({ ok: true });
    },
  };
}

it('记下每行什么时候建、谁最近改过；三种来源各写成自己的身份，复制行按现在新建', async ({ onTestFinished }) => {
  const p = await systemColumns();
  onTestFinished(p.close);
  const { tableId, command, addColumn, addRow, readRow, set, minute } = p;
  const name = await addColumn({ name: '名称', type: 'text' });
  const born = minute(1);
  const id = await addRow({ [name]: '框架协议' }, 'external');
  const records = createSemanticRecordPort(p.hookDb, p.projectId);
  expect(records.readCellSource(id, name)).toMatchObject({ kind: 'external', runId: expect.any(String) });

  // 建列时已有的行就有值，不当成一次修改。
  minute(2);
  const created = await addColumn({ name: '创建时间', type: 'created_time', settings: { dateFormat: 'slash' } });
  const modified = await addColumn({ name: '修改时间', type: 'modified_time' });
  const editor = await addColumn({ name: '修改人', type: 'modified_by' });
  const stamps = async (target = id) => {
    const { cells } = await readRow(target);
    return [cells[created], cells[modified], cells[editor]];
  };
  expect(await stamps()).toEqual([born, born, outside]);
  expect((await readRow(id)).presentation?.[editor]?.text).toBe('外部 Agent');

  let at = minute(3);
  await set('user', id, name, '补充协议');
  expect(await stamps()).toEqual([born, at, user]);
  expect(records.readCellSource(id, name)).toMatchObject({ kind: 'user' });
  at = minute(4);
  await set('agent', id, name, '保密协议');
  expect(await stamps()).toEqual([born, at, agent]);
  expect(records.readCellSource(id, name)).toMatchObject({ kind: 'run' });
  expect((await readRow(id)).presentation?.[editor]?.text).toBe('审稿助手');
  at = minute(5);
  await set('external', id, name, '终稿');
  expect(await stamps()).toEqual([born, at, outside]);

  at = minute(6);
  const copy = rowId.parse(
    await command('agent', ['write', 'duplicate', tableId, id, String((await readRow(id)).version)])
  ).rowId;
  expect(await stamps(copy)).toEqual([at, at, agent]);
  expect((await readRow(copy)).cells[name]).toBe('终稿');
});

it('系统列只读：写入、清空、改型、唯一约束、任务用途和导入都进不去', async ({ onTestFinished }) => {
  const p = await systemColumns();
  onTestFinished(p.close);
  const { db, projectId, tableId, command, addColumn, addRow, readRow, revision, source } = p;
  const name = await addColumn({ name: '名称', type: 'text' });
  const moment = await addColumn({ name: '开会时间', type: 'datetime' });
  const modified = await addColumn({ name: '修改时间', type: 'modified_time' });
  const editor = await addColumn({ name: '修改人', type: 'modified_by' });
  const id = await addRow({ [name]: '甲' });
  const before = await readRow(id);
  const failed = z.object({ message: z.string() });
  for (const [columnId, value] of [[modified, '2020-01-01T00:00:00Z'], [modified, null], [editor, user]] as const) {
    const refused = await command('agent', ['write', 'set', tableId, id, String(before.version), columnId, JSON.stringify(value)], undefined, 1);
    expect(failed.parse(refused).message).toContain('只读的系统列');
    expect(await source.writeCell({ containerId: tableId, rowId: id, columnId, expectedVersion: before.version, value }))
      .toMatchObject({ ok: false, message: expect.stringContaining('只读的系统列') });
  }
  for (const [columnId, type] of [[modified, 'datetime'], [editor, 'assignee'], [editor, 'task_assignee'], [moment, 'modified_time']] as const)
    expect(failed.parse(await command('agent', ['read', 'column-preview', tableId, columnId, type], undefined, 1)).message)
      .toContain('系统列');
  expect(changeColumn(db, projectId, {
    kind: 'unique', containerId: tableId, columnId: modified, expectedLayoutRevision: Number(revision()), unique: true,
  })).toMatchObject({ ok: false });

  // 导出照常带上；按同样的表头导回时这几列跳过，值由系统写成这次导入。
  const runtime = createBaseRows()(db, projectId);
  const { text } = await exportCsv(db, runtime, tableId);
  expect(text).toContain(String(before.cells[modified]));
  const preview = previewCsv(db, projectId, runtime, tableId, text);
  expect(preview.columns.map(c => [c.name, c.action])).toEqual([
    ['名称', 'match'], ['开会时间', 'match'], ['修改时间', 'skip'], ['修改人', 'skip'],
  ]);
  const imported = p.minute(9);
  expect(await importCsv(db, projectId, runtime, {
    containerId: tableId, key: 'back', createColumns: [], expectedRevision: Number(revision()), text,
  })).toMatchObject({ ok: true, committed: 1 });
  const { rows } = await source.readWindow({
    containerId: tableId, columnIds: [name, modified], sorts: [], window: { kind: 'range', start: 0, limit: 10 },
  });
  expect(rows.map(item => item.cells[modified])).toEqual([before.cells[modified], imported]);
  expect((await readRow(id)).cells).toEqual(before.cells);
});

it('Agent 改动和改动记录只列真正被改的格，复制系统列不算改了每一行', async ({ onTestFinished }) => {
  const p = await systemColumns();
  onTestFinished(p.close);
  const { context, tableId, command, addColumn, set, revision, source, readRow } = p;
  const name = await addColumn({ name: '名称', type: 'text' });
  const modified = await addColumn({ name: '修改时间', type: 'modified_time' });
  await addColumn({ name: '修改人', type: 'modified_by' });
  // 行是用户建的，否则 Agent 新建的行整行算“新增”，不再逐格列出。
  const added = createSemanticRecordPort(p.hookDb, p.projectId).write({
    kind: 'create', containerId: tableId, expectedRevision: 0, positionKey: 'a0', cells: { [name]: { value: '甲' } },
  });
  assert(added.kind === 'written');
  const { id } = added.receipt;
  const request = (value: object) =>
    handleAgentReview({ getServices: () => context }, undefined, { containerId: tableId, ...value });
  const reviewed = () =>
    baseAgentGroupSummariesSchema.parse(request({ op: 'list' })).flatMap(group =>
      baseAgentReviewPageSchema.parse(request({ op: 'page', groupId: group.id, offset: 0 })).records
        .flatMap(record => record.cells.map(cell => cell.columnId)));
  p.minute(1);
  await set('user', id, name, '乙');
  p.minute(2);
  await set('agent', id, name, '丙');
  const cells = reviewed();
  expect(cells).toEqual([name]);

  p.minute(3);
  const before = (await readRow(id)).cells[modified];
  const viewId = 'edits';
  editLayout(p.db, p.projectId, tableId, Number(revision()), {
    kind: 'add',
    view: {
      id: viewId, name: '改动', type: 'grid', rowHeight: 36,
      visibleColumns: [{ columnId: name }, { columnId: modified }],
      filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] }, group: null,
    },
  });
  const copy = column.parse(await command('agent', [
    'structure', 'column-duplicate', tableId, modified, revision(), viewId,
  ])).columnId;
  expect(readLayout(p.db, tableId).columns.find(c => c.columnId === copy)?.type).toBe('modified_time');
  expect((await readRow(id)).cells[copy]).toBe(before);
  expect(reviewed()).toEqual(cells);
  const history = await source.readHistory(tableId, id);
  expect(history.entries.flatMap(entry => entry.changes ?? []).map(change => change.columnId)).toEqual([name, name, name]);
});

it('修改时间能排序和按相对日期筛选，修改人能按身份筛选，两者都不分组', async ({ onTestFinished }) => {
  const p = await systemColumns();
  onTestFinished(p.close);
  const { tableId, addColumn, addRow, set, source } = p;
  const name = await addColumn({ name: '名称', type: 'text' });
  const modified = await addColumn({ name: '修改时间', type: 'modified_time' });
  const editor = await addColumn({ name: '修改人', type: 'modified_by' });
  const old = await addRow({ [name]: '旧' });
  p.minute(3 * 24 * 60);
  const byAgent = await addRow({ [name]: '新一' });
  p.minute(3 * 24 * 60 + 1);
  const byUser = await addRow({ [name]: '新二' });
  p.minute(3 * 24 * 60 + 2);
  await set('user', byUser, name, '改过');
  const ids = async (extra: object) =>
    (await source.readWindow({ containerId: tableId, columnIds: [name], sorts: [], window: { kind: 'range', start: 0, limit: 10 }, ...extra }))
      .rows.map(item => item.rowId);
  expect(await ids({ sorts: [{ columnId: modified, direction: 'desc' }] })).toEqual([byUser, byAgent, old]);
  expect(await ids({
    filter: { kind: 'all', terms: [], relativeDates: [{ fieldId: modified, period: 'today' }] },
    sorts: [{ columnId: modified, direction: 'asc' }],
  })).toEqual([byAgent, byUser]);
  expect(await ids({ filter: { kind: 'all', terms: [{ kind: 'actor_is', fieldId: editor, actor: user.actor }] } })).toEqual([byUser]);
  for (const columnId of [modified, editor])
    await expect(source.groups?.({ containerId: tableId, sorts: [] }, columnId)).rejects.toThrow('不支持分组');
});
