import { createWorkbenchBatches } from 'src/app-hosts/linnya/application/workbench';
import { formatNeeds } from 'src/app-hosts/linnya/application/core-cli/functions/needsCommand';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import { WorkbenchBatchPendingSchema, WorkbenchBatchResultSchema } from '@app/schemas/workbench-batch';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatchRecordClaimRevocation } from 'src/app-hosts/linnya/application/semantic-records/orchestration/recordClaimRevocationEvent';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { startWorkbenchHttp } from 'src/app-hosts/linnya/application/workbench/__tests__/workbenchHttp';
import { createSqliteConversationDecisions } from 'src/app-hosts/linnya/adapters/persistence/conversation-decisions';
import { createConversationActivityPorts } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import { createWorkbenchPorts } from 'src/app-hosts/linnya/adapters/workbench';
import { withActionActor } from 'src/domains/action-ledger';
import { WorkbenchHandledPageSchema, WorkbenchSummarySchema } from '@app/schemas/workbench';
import { expect, it, vi } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { subscribeToAnyRecordChange } from 'src/domains/semantic-layer';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { setColumnValues } from '../base/src/backend/features/gridOperations/setColumnValues';
import { readManagementWindow } from '../base/src/backend/features/projectManagement/taskWindow';
import { projectWorkItems } from '../base/src/backend/features/projectManagement/workItems';
import { basePluginMeta } from '../base/src/shared/manifest/basePlugin';
import { claimEndNotice } from '../base/src/shared/features/tasks/claimEndNotice';
import { taskTable } from './fixtures/baseTaskTable';

const period = { today: '2026-12-30', completedSince: 0 };
const me = { kind: 'actor', actor: { kind: 'user', id: 'local' } } as const;

function taskWorkbenchPorts(db: Parameters<typeof createWorkbenchPorts>[0], reportFailure: (name: string, error: unknown) => void) {
  const fail = (): never => { throw new Error('不应恢复运行或读消息'); };
  return createWorkbenchPorts(db, {
    activity: createConversationActivityPorts(db, { readControlPending: () => [] }),
    respond: fail, readMessageTail: fail, listSchedules: () => [], decisions: { listAwaitingUser: async () => [] },
    delegations: { findByConversation: () => null }, reportFailure,
  });
}

// 宿主的跨项目汇总与项目管理页用同一条“等用户处理”规则，只多给出原因、说明和等待起点。
it('summarises the tasks waiting for the user exactly as the management page lists them', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { status, instructions, assignee } = p.roles;
  const submitted = p.seed({ [status]: p.todo, [instructions]: '第一章' });
  // 标着进行中却没有执行者：该由 Agent 核实，不报告成用户待办。
  p.seed({ [status]: p.doing, [instructions]: '第二章' });
  const returned = p.seed({ [status]: p.review, [instructions]: '第三章', [assignee]: me });
  const claimed = p.seed({ [status]: p.todo, [instructions]: '第四章' });
  for (const value of [p.todo, p.done, p.done, p.canceled]) p.seed({ [status]: value, [instructions]: '其他' });
  p.seed({ [instructions]: '没填状态' });
  const before = Date.now();
  expect(await p.cli(['task', 'claim', p.table, claimed, '1', 'claim-4'])).toMatchObject({ ok: true });
  expect(await p.cli(['task', 'claim', p.table, submitted, '1', 'claim-1'])).toMatchObject({ ok: true });
  expect(await p.cli(['task', 'submit', p.table, submitted, '3', 'submit-1', '初稿已写完'])).toMatchObject({ ok: true });
  expect(p.ui({ table: p.table, rowId: returned, revision: 1, key: 'r', action: 'return', note: '请核对引文' })).toMatchObject({ ok: true });

  const empty = createProjectLifecycle(p.db).create({ name: '空项目' });
  const result = await projectWorkItems(() => p.db, openBaseRecords).read([p.projectId, empty], period);
  expect(result[1]).toEqual({ projectId: empty, state: 'no_source' });
  const items = result[0];
  if (items?.state !== 'ready') throw new Error('应读到任务表');
  expect(items).toMatchObject({
    sourceCount: 1,
    // 已取消的不计；待办是退回的那条和本来就排队的那条。
    counts: { triage: 0, todo: 2, doing: 2, review: 1, done: 2, uncategorized: 1 },
  });
  expect(Object.fromEntries(items.needs.map(need => [need.recordId, [need.cause, need.note]]))).toEqual({
    [submitted]: ['review', '初稿已写完'],
    [returned]: ['returned', '请核对引文'],
  });
  expect(items.needs.every(need => need.since > before - 60_000 && need.documentId === p.table)).toBe(true);
  const listed = readManagementWindow(p.db, p.projectId, p.records, 'waiting', 0, 50);
  expect(items.needs.map(need => need.recordId).sort()).toEqual(listed.rows.map(row => row.rowId).sort());
});

it('keeps a table without a task status column apart from an empty task table, and fails loudly when the workspace is gone', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const read = () => projectWorkItems(() => p.db, openBaseRecords).read([p.projectId], period);
  expect(await read()).toMatchObject([{ state: 'ready', sourceCount: 1, counts: { todo: 0 }, needs: [] }]);
  // 项目里还有一张没有状态列的普通表；任务表进回收站后，不能把普通表当成空任务表。
  p.context.workspaceService.deleteNode(p.table);
  expect(await read()).toEqual([{ projectId: p.projectId, state: 'no_source' }]);
  expect(() => projectWorkItems(() => { throw new Error('缺少工作区服务。'); }, openBaseRecords).read([p.projectId], period)).toThrow();
});

it('announces committed record changes in any project once per batch and nothing for a rolled back one', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const listener = vi.fn();
  const stop = subscribeToAnyRecordChange(p.db, listener);
  p.seed({ [p.roles.status]: p.todo });
  await vi.waitFor(() => expect(listener).toHaveBeenCalled());
  const seen = listener.mock.calls.length;
  expect(() => p.db.transaction(() => {
    p.seed({ [p.roles.status]: p.todo });
    throw new Error('rollback');
  })()).toThrow('rollback');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(listener).toHaveBeenCalledTimes(seen);
  stop();
  p.seed({ [p.roles.status]: p.todo });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(listener).toHaveBeenCalledTimes(seen);
});

it('按自然日计算到期，跨年时含今天和第三天，取消和完成都不计；移除截止列后仍能统计完成', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { status, due } = p.roles;
  for (const date of ['2026-12-29', '2026-12-30', '2027-01-01', '2027-01-02']) {
    p.seed({ [status]: p.todo, [due]: date });
  }
  p.seed({ [status]: p.done, [due]: '2026-12-28' });
  p.seed({ [status]: p.canceled, [due]: '2026-12-31' });
  p.seed({ [status]: p.doing });
  const read = () => projectWorkItems(() => p.db, openBaseRecords).read([p.projectId], period);
  expect(await read()).toMatchObject([{ overdueCount: 1, dueSoonCount: 2, completedCount: 1 }]);
  expect(changeColumn(p.db, p.projectId, {
    kind: 'remove', containerId: p.table, columnId: due, expectedLayoutRevision: p.layout().revision,
  })).toMatchObject({ ok: true });
  expect(await read()).toMatchObject([{ overdueCount: 0, dueSoonCount: 0, completedCount: 1 }]);
});

it('修改说明、重写同值都不会刷新完成时间，重新打开再完成只算最后一次', async ({ onTestFinished }) => {
  // 语义层打开时绑定时钟，必须在建表之前安装，才能让同一个记录端口跨过统计起点。
  const completedSince = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(completedSince - 1);
  onTestFinished(() => clock.mockRestore());
  const p = await taskTable();
  onTestFinished(p.close);
  const { status, instructions } = p.roles;
  const id = p.seed({ [status]: p.done });
  clock.mockReturnValue(completedSince);
  const read = () => projectWorkItems(() => p.db, openBaseRecords).read([p.projectId], { ...period, completedSince });
  function set(field: string, value: string) {
    const row = p.records.read(id);
    assert(row);
    expect(p.records.write({ kind: 'set', id, expectedRevision: row.revision, cells: { [field]: { value } } })).toMatchObject({ kind: 'written' });
  }
  set(instructions, '修正引用');
  set(status, p.done);
  expect(await read()).toMatchObject([{ completedCount: 0 }]);
  set(status, p.todo);
  expect(await read()).toMatchObject([{ completedCount: 0 }]);
  set(status, p.done);
  expect(await read()).toMatchObject([{ completedCount: 1 }]);
  set(status, p.todo);
  expect(await read()).toMatchObject([{ completedCount: 0 }]);
});

it('总览按最近交付的顺序列活动文档和记录所在表，审核沿用行版本、验收结论与原请求回执', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, projectId, table, otherId, roles, records } = p;
  const acceptance = p.acceptance();
  const tag = readLayout(db, otherId).tableTagId;
  assert(tag);
  const doc = (name: string) => {
    const { id } = p.context.workspaceService.createNode({ type: 'document', projectId, name });
    const ref = { kind: 'document', id } as const;
    createHostSemanticLayer(db).tagObject({ projectId, ref, expectedRevision: 0 }, [tag]);
    return ref;
  };
  const row = () => {
    const result = records.write({ kind: 'create', containerId: otherId, positionKey: 'a', expectedRevision: 0, cells: {} });
    assert(result.kind === 'written');
    return { kind: 'record', id: result.receipt.id } as const;
  };
  const first = doc('初稿'), gone = doc('废稿'), moved = doc('已移交'), last = doc('附录');
  const id = p.seed({
    [roles.status]: p.todo, [roles.outputs]: { kind: 'relation', targets: [first, row(), gone, row(), moved, last] },
  });
  expect(await p.cli(['task', 'claim', table, id, '1', 'claim'])).toMatchObject({ ok: true });
  expect(await p.cli(['task', 'submit', table, id, '3', 'submit', '请核对'])).toMatchObject({ ok: true });
  p.context.workspaceService.renameNode(first.id, '修改稿');
  p.context.workspaceService.deleteNode(gone.id);
  transferWorkspaceNode({ db, nodeId: moved.id, targetProjectId: createProjectLifecycle(db).create({ name: '另一个项目' }) });
  let enabled = true;
  const api = await startWorkbenchHttp({
    ...taskWorkbenchPorts(db, (_, error) => { throw error; }),
    workItems: () => enabled ? [projectWorkItems(() => db, openBaseRecords)] : [],
  });
  onTestFinished(api.close);
  const summary = WorkbenchSummarySchema.parse(await (await api.request('/summary')).json());
  const need = summary.projects.find(project => project.project_id === projectId)?.needs[0];
  assert(need?.kind === 'task');
  expect(need.deliverables.map(output => output.document_node_id)).toEqual([first.id, otherId, last.id]);
  expect(need.deliverables[0]?.title).toBe('修改稿');
  const review = (body: unknown) => api.request('/tasks/review', 'POST', body);
  const approval = { project_id: projectId, document_node_id: table, record_id: id, revision: need.revision, request_id: 'approve', action: 'approve' };
  const stale = await review({ ...approval, revision: need.revision - 1 });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ code: 'workbench.task_changed' });
  expect((await review({ ...approval, record_id: 'gone' })).status).toBe(409);
  expect((await review(approval)).status).toBe(204);
  expect((await review(approval)).status).toBe(204);
  expect(records.read(id)).toMatchObject({ revision: need.revision + 1, values: {
    [roles.status]: p.done, [acceptance.id]: acceptance.passedId,
  } });
  expect((await review({ ...approval, revision: need.revision + 1, request_id: 'again' })).status).toBe(409);
  const next = p.seed({ [roles.status]: p.review });
  const sendBack = { ...approval, record_id: next, revision: 1, request_id: 'return', action: 'return', note: '补上依据' };
  expect((await review({ ...sendBack, note: ' ' })).status).toBe(400);
  expect((await review(sendBack)).status).toBe(204);
  expect(records.read(next)?.values).toMatchObject({ [roles.status]: p.todo, [acceptance.id]: acceptance.rejectedId });
  expect((await review({ ...approval, document_node_id: first.id })).status).toBe(404);
  const handled = async () => WorkbenchHandledPageSchema.parse(await (await api.request('/handled')).json());
  expect((await handled()).items).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'task', record_id: id, outcome: 'approved', note: null }),
    expect.objectContaining({ kind: 'task', record_id: next, outcome: 'returned', note: '补上依据' }),
  ]));
  // 面板还开着时表被移进回收站：按“已变动”处理，界面会重读汇总，不能报成找不到来源。
  const orphan = p.seed({ [roles.status]: p.review });
  p.context.workspaceService.deleteNode(table);
  expect((await review({ ...approval, record_id: orphan, revision: 1, request_id: 'trashed' })).status).toBe(409);
  expect((await handled()).items).toEqual([]);
  enabled = false;
  const disabled = await review(approval);
  expect(disabled.status).toBe(404);
  expect(await disabled.json()).toEqual({ code: 'workbench.task_not_found' });
});

it('只列用户本人的审核和退回后做完的任务，改说明不刷新时刻，回收后不再显示', async ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  onTestFinished(() => clock.mockRestore());
  const p = await taskTable();
  onTestFinished(p.close);
  const { projectId, table, roles: { status, assignee, instructions } } = p;
  const source = projectWorkItems(() => p.db, openBaseRecords);
  const read = (before = 10000) => source.readHandled([projectId], before, 51);
  const returned = p.seed({ [status]: p.review, [assignee]: me });
  const synced = p.seed({ [status]: p.review, [assignee]: me });
  for (const id of [returned, synced]) {
    expect(await p.cli(['task', 'return', table, id, '1', `return-${id}`, '交给用户'])).toMatchObject({ ok: true });
  }
  expect(await read()).toEqual([]);
  clock.mockReturnValue(200);
  const complete = (id: string) => p.records.write({ kind: 'set', id, expectedRevision: 2, cells: { [status]: { value: p.done } } });
  expect(complete(returned)).toMatchObject({ kind: 'written' });
  expect(withActionActor({ kind: 'run', runId: 'r', rootRunId: 'r', parentRunId: null, conversationId: 'editor', toolCallId: null },
    () => complete(synced))).toMatchObject({ kind: 'written' });
  clock.mockReturnValue(300);
  expect(p.records.write({ kind: 'set', id: returned, expectedRevision: 3, cells: { [instructions]: { value: '整理完成' } } }))
    .toMatchObject({ kind: 'written' });
  const reclaim = p.seed({ [status]: p.doing });
  expect(p.ui({ table, rowId: reclaim, revision: 1, key: 'back', action: 'reclaim' })).toMatchObject({ ok: true });
  clock.mockReturnValue(400);
  const cancel = p.seed({ [status]: p.doing });
  expect(p.ui({ table, rowId: cancel, revision: 1, key: 'stop', action: 'cancel', note: '不用做了' })).toMatchObject({ ok: true });
  expect(await read()).toMatchObject([
    { recordId: cancel, at: 400, outcome: 'cancelled', note: '不用做了' },
    { recordId: reclaim, at: 300, outcome: 'reclaimed', note: null },
    { recordId: returned, at: 200, outcome: 'completed', note: null },
  ]);
  expect(await read(200)).toEqual([]);
  expect(p.records.write({ kind: 'trash', id: cancel, expectedRevision: 2 })).toMatchObject({ kind: 'written' });
  expect(await source.readHandled([projectId], 500, 1)).toMatchObject([{ recordId: reclaim }]);
});

it('直接改状态结束领取保留用户动作，不把自动说明当作用户留言', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  p.db.prepare(`INSERT INTO conversations (conversation_id, project_id, created_at, last_event_at)
    VALUES ('editor', ?, 1, 1)`).run(p.projectId);
  const rowId = p.seed({ [p.roles.status]: p.todo });
  expect(await p.cli(['task', 'claim', p.table, rowId, '1', 'claim'])).toMatchObject({ ok: true });
  const source = p.rowsFor(p.db, p.projectId, true, p.event).source;
  const edit = await withActionActor({ kind: 'user' }, () => dispatchRecordClaimRevocation(
    p.event, { projectId: p.projectId, id: rowId, expectedRevision: 3 }, new AbortController().signal,
    () => source.writeCell({ containerId: p.table, rowId, expectedVersion: 3, columnId: p.roles.status, value: p.done })
  ));
  expect(edit).toMatchObject({ ok: true });
  const plugin = projectWorkItems(() => p.db, openBaseRecords);
  expect(await plugin.readHandled([p.projectId], Date.now() + 1, 51)).toMatchObject([
    { recordId: rowId, outcome: 'reclaimed', note: null },
  ]);
});

it('一次批量改完六十条已领取的任务，同毫秒的审核都在首页，翻到末页每件恰好出现一次', async ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  onTestFinished(() => clock.mockRestore());
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, projectId, table, roles: { status } } = p;
  db.prepare('INSERT INTO conversations (conversation_id,title,project_id,created_at,last_event_at) VALUES (?,?,?,1,1)')
    .run('editor', '编辑', projectId);
  const earlier = Array.from({ length: 3 }, () => p.seed({ [status]: p.review }));
  for (const rowId of earlier) {
    expect(p.ui({ action: 'approve', table, rowId, revision: 1, key: rowId })).toMatchObject({ ok: true });
  }
  const batch = Array.from({ length: 60 }, () => p.seed({ [status]: p.todo }));
  for (const id of batch) {
    expect(await p.cli(['task', 'claim', table, id, '1', id])).toMatchObject({ ok: true });
  }
  const targets = batch.map(id => ({
    id, projectId, expectedRevision: 3, notice: claimEndNotice(id, { kind: 'status', label: '定稿' }), stopActiveRun: false,
  }));
  const claimEnds = Object.fromEntries(targets.map(({ id, notice, stopActiveRun }) => [id, { notice, stopActiveRun }]));
  const runtime = p.rowsFor(db, projectId, true, p.event);
  clock.mockReturnValue(200);
  const edit = await withActionActor({ kind: 'user' }, () => dispatchRecordClaimRevocation(
    p.event, targets, new AbortController().signal, () => setColumnValues(runtime, {
      containerId: table, columnId: status, value: p.done, rows: batch.map(rowId => ({ rowId, expectedVersion: 3 })),
    }, { kind: 'renderer', event: p.event, claimEnds })
  ));
  expect(edit).toMatchObject({ ok: true });
  const api = await startWorkbenchHttp({
    ...taskWorkbenchPorts(db, (_, error) => { throw error; }), workItems: () => [projectWorkItems(() => db, openBaseRecords)],
  });
  onTestFinished(api.close);
  async function page(path: string) {
    const result = WorkbenchHandledPageSchema.parse(await (await api.request(path)).json());
    expect(result.unavailable).toEqual([]);
    const ids = result.items.map(item => {
      assert(item.kind === 'task');
      return item.record_id;
    });
    return { ids: ids.sort(), next: result.next_before };
  }
  const first = await page('/handled');
  expect(first).toEqual({ ids: batch.sort(), next: 200 });
  expect(await page(`/handled?before=${first.next}`)).toEqual({ ids: earlier.sort(), next: null });
});

it('已处理按答复时间合并工具、决策、任务，同毫秒跨来源一起翻页，失败来源不影响其余来源', async ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  onTestFinished(() => clock.mockRestore());
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, projectId } = p;
  db.prepare('INSERT INTO conversations(conversation_id, project_id, title, created_at, last_event_at) VALUES (?,?,?,1,1)')
    .run('chat', projectId, '整理计划');
  db.prepare(`INSERT INTO runs(id, conversation_id, kind, status, start_ts, metadata_json)
    VALUES ('run','chat','agent','completed',1,'{"lane":"foreground"}')`).run();
  const append = db.prepare('INSERT INTO events(id, run_id, type, ts, payload) VALUES (?,\'run\',?,?,?)');
  function reply(id: string, at: number, status: string, ask = false) {
    const data = ask ? { questionnaireId: id, allowSkip: true, submitLabel: '提交', questions: [
      { type: 'text', id: 'a', question: '第一题' }, { type: 'text', id: 'b', question: '第二题' },
    ] } : status === 'modified' ? undefined : { title: '确认时间', path: '/private/plan' };
    append.run(`wait-${id}`, 'requires_user_interaction', 10, JSON.stringify({
      interaction_id: id, tool_call_id: id, form: { data }, resume_token: 'private-token',
    }));
    append.run(`reply-${id}`, 'tool_output', at, JSON.stringify({
      tool_name: ask ? 'ask' : 'confirm', tool_call_id: id, observation: 'private-command',
      metadata: { interaction: { status, submittedAt: at, response: { secret: 'private-args' } } },
    }));
  }
  const proposal = { title: '发布哪一版', body: '调整后请审核',
    options: [{ id: 'a', label: '精简版', detail: null }, { id: 'b', label: '完整版', detail: null }],
    recommended_option_id: 'b', meanwhile: null, materials: [] };
  const cards = createSqliteConversationDecisions(db);
  const propose = (id: string) => cards.insert({ id, conversationId: 'chat', runId: 'run', externalSender: null, createdAt: 2, proposal });
  function decision(id: string, at: number, by: 'user' | 'lead' = 'user') {
    propose(id);
    cards.answer(id, { option_id: 'a', note: '先试用', answered_by: by, answered_at: at });
  }
  propose('withdrawn');
  cards.close('withdrawn', { runId: 'run', replacedBy: null });
  propose('replaced');
  cards.close('replaced', { runId: 'run', replacedBy: 'same' });
  for (let n = 0; n < 48; n++) decision(`choice-${n}`, 1100 + n);
  decision('lead', 1199, 'lead');
  decision('same', 1000);
  reply('confirmation', 1000, 'approved');
  reply('form', 700, 'modified');
  reply('survey', 600, 'submitted', true);
  const rowId = p.seed({ [p.roles.status]: p.review });
  expect(p.ui({ action: 'approve', table: p.table, rowId, key: 'approve', revision: 1, note: '可交付' })).toMatchObject({ ok: true });
  const source = projectWorkItems(() => db, openBaseRecords);
  const fail = (): never => { throw new Error('private-details'); };
  const failures: string[] = [];
  let broken = false;
  let questionsFailed = false;
  const ports = taskWorkbenchPorts(db, name => failures.push(name));
  const api = await startWorkbenchHttp({
    ...ports, now: () => 1200,
    readInteractionReplies: (before, limit) => questionsFailed ? fail() : ports.readInteractionReplies(before, limit),
    readDecisionAnswers: (before, limit) => broken ? fail() : ports.readDecisionAnswers(before, limit),
    workItems: () => broken ? [source, { ...source, readHandled: fail }] : [source],
  });
  onTestFinished(api.close);
  async function page(path = '') {
    const response = await api.request(`/handled${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    return WorkbenchHandledPageSchema.parse(await response.json());
  }
  const first = await page();
  expect(first.items.slice(0, 48).map(item => item.id)).toEqual(Array.from({ length: 48 }, (_, i) => `choice-${47 - i}`));
  expect(first.next_before).toBe(1000);
  const sameTime = first.items.slice(48);
  expect(sameTime).toMatchObject([
    { kind: 'decision', at: 1000, id: 'same', option_label: '精简版', note: '先试用' },
    { kind: 'question', at: 1000, id: 'confirmation', title: '确认时间', question_count: null, outcome: 'approved', answers: [] },
    { kind: 'task', at: 1000, record_id: rowId, outcome: 'approved', note: '可交付' },
  ]);
  const second = await page(`?before=${first.next_before}`);
  expect(second).toMatchObject({ unavailable: [], next_before: null, items: [
    { kind: 'question', at: 700, title: '整理计划', outcome: 'modified', answers: [] },
    { kind: 'question', at: 600, title: '第一题', question_count: 2, outcome: 'answered', answers: [] },
  ] });
  expect(JSON.stringify([first, second])).not.toContain('private');
  expect((await api.request('/handled?before=-1')).status).toBe(400);
  broken = true;
  const partial = await page();
  expect(partial.unavailable.sort()).toEqual(['decisions', 'tasks']);
  expect(failures.sort()).toEqual(['decisions', 'tasks']);
  expect(partial.items).toEqual([...sameTime, ...second.items].filter(item => item.kind !== 'decision'));
  broken = false;
  questionsFailed = true;
  expect(await page('?before=1001')).toEqual({
    items: sameTime.filter(item => item.kind !== 'question'), unavailable: ['questions'], next_before: null,
  });
  questionsFailed = false;
  db.prepare('UPDATE projects SET deleted_at=1200 WHERE id=?').run(projectId);
  expect(await page()).toEqual({ items: [], next_before: null, unavailable: [] });
});

it('一并确认只通过用户勾选且版本仍相同的待审核任务，逐件失败不影响其余任务', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, roles, projectId, table, records } = p;
  const seed = () => p.seed({ [roles.status]: p.review });
  const stale = seed(), broken = seed(), approve = seed(), omitted = seed();
  // 退回给用户本人做的任务没有可通过的交付，不进清单。
  const manual = p.seed({ [roles.status]: p.review, [roles.assignee]: me });
  expect(p.ui({ table, rowId: manual, revision: 1, key: 'back-to-me', action: 'return', note: '我来改' })).toMatchObject({ ok: true });
  const source = projectWorkItems(() => db, openBaseRecords);
  const realReview = source.review.bind(source);
  const review = vi.spyOn(source, 'review').mockImplementation(request => {
    if (request.recordId === broken) throw new Error('该条目审核失败');
    return realReview(request);
  });
  const ports = { ...taskWorkbenchPorts(db, vi.fn()), workItems: () => [source] };
  const unused = async (): Promise<never> => { throw new Error('没有决策卡'); };
  const batches = createWorkbenchBatches({ ports, decisions: { readCard: unused, answerAsUser: unused },
    onChanged: vi.fn(), notify: async () => undefined });
  const api = await startWorkbenchHttp(ports, batches);
  onTestFinished(api.close);
  const result = batches.confirm({ projectId, signal: new AbortController().signal, requester: { kind: 'external', name: null },
    selection: { allProjects: false, choices: new Map(), except: new Set() } });
  await vi.waitFor(() => expect(batches.pending()).not.toBeNull());
  const { batch } = WorkbenchBatchPendingSchema.parse(await (await api.request('/batch')).json());
  assert(batch);
  expect(batch.skipped).toMatchObject([{ id: manual, reason: 'needs_answer' }]);
  expect(await p.cli(['write', 'set', table, stale, '1', roles.instructions, '"已改稿"'])).toMatchObject({ ok: true });
  const reply = () => api.request(`/batch/${batch.id}/reply`, 'POST', { item_ids: [stale, broken, approve, approve] });
  const response = await reply();
  expect(WorkbenchBatchResultSchema.parse(await response.json()).results).toEqual(expect.arrayContaining([
    { id: stale, outcome: 'changed' }, { id: broken, outcome: 'failed' }, { id: approve, outcome: 'done' },
  ]));
  expect((await result).state).toBe('completed');
  expect((await reply()).status).toBe(409);
  expect(review).toHaveBeenCalledTimes(3);
  const approval = review.mock.calls.find(([item]) => item.recordId === approve)?.[0];
  assert(approval);
  expect(approval.requestId).toBe(`${batch.id}:${approve}`);
  expect(await realReview(approval)).toEqual({ kind: 'done' });
  for (const id of [stale, broken, omitted]) expect(records.read(id)?.values[roles.status]).toBe(p.review);
  expect(records.read(approve)?.values[roles.status]).toBe(p.done);
  expect(WorkbenchHandledPageSchema.parse(await (await api.request('/handled')).json()).items)
    .toMatchObject([
      { kind: 'task', record_id: approve, outcome: 'approved' },
      { kind: 'task', record_id: manual, outcome: 'returned' },
    ]);
});

it('停用、卸载表格插件后说明任务未计入，不说成没有待办；没有表格的项目不受影响，重新启用后恢复', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { db, roles, projectId } = p;
  const emptyId = createProjectLifecycle(db).create({ name: '没有表格的项目' });
  p.seed({ [roles.status]: p.review, [roles.instructions]: '第一章' });
  backendPluginRegistry.clear();
  backendPluginRegistry.register({ meta: basePluginMeta });
  onTestFinished(() => { backendPluginRegistry.clear(); clearPluginRuntimeStateForTests(); });
  let enabled = false;
  setPluginRuntimeStateForTests({ installedPluginIds: ['base'] });
  const ports = {
    ...taskWorkbenchPorts(db, (_, error) => { throw error; }),
    workItems: () => enabled ? [projectWorkItems(() => db, openBaseRecords)] : [],
  };
  const unused = async (): Promise<never> => { throw new Error('没有决策卡'); };
  const batches = createWorkbenchBatches({ ports, decisions: { readCard: unused, answerAsUser: unused },
    onChanged: vi.fn(), notify: async () => undefined });
  const api = await startWorkbenchHttp(ports, batches);
  onTestFinished(api.close);
  const tasks = async () => new Map(WorkbenchSummarySchema.parse(await (await api.request('/summary')).json())
    .projects.map(project => [project.project_id, project.tasks]));
  const list = async (id: string) => formatNeeds(await batches.list(id, new AbortController().signal));

  const off = await tasks();
  expect(off.get(projectId)).toEqual({ state: 'plugin_off', plugin_name: '多维表格', installed: true });
  expect(off.get(emptyId)).toEqual({ state: 'no_table' });
  expect(await list(projectId)).toContain('当前项目的任务待办未计入：需要“多维表格”插件，目前未启用');
  expect(await list(emptyId)).not.toContain('多维表格');

  // 卸载并重启后插件不再加载，只剩安装包里的清单认得这种文件。
  const bundledRoot = mkdtempSync(join(tmpdir(), 'bundled-plugins-'));
  onTestFinished(() => rmSync(bundledRoot, { recursive: true, force: true }));
  mkdirSync(join(bundledRoot, 'base'));
  copyFileSync(new URL('../base/plugin.json', import.meta.url), join(bundledRoot, 'base/plugin.json'));
  vi.stubEnv('LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT', bundledRoot);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  backendPluginRegistry.clear();
  setPluginRuntimeStateForTests({});
  const removed = await tasks();
  expect(removed.get(projectId)).toEqual({ state: 'plugin_off', plugin_name: '多维表格', installed: false });
  expect(removed.get(emptyId)).toEqual({ state: 'no_table' });
  expect(await list(projectId)).toContain('需要“多维表格”插件，目前未安装');

  enabled = true;
  setPluginRuntimeStateForTests({ enabledPluginIds: ['base'] });
  expect((await tasks()).get(projectId)?.state).toBe('ready');
  expect(await list(projectId)).toContain('第一章');
  expect(await list(projectId)).not.toContain('未计入');
});
