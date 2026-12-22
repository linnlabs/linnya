import { MarkdownDocumentService } from 'src/domains/markdown';
import { setColumnValues } from '../base/src/backend/features/gridOperations/setColumnValues';
import { actOnTask } from '../base/src/backend/features/tasks/actions';
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { claimEndNotice } from '../base/src/shared/features/tasks/claimEndNotice';
import { moveBoardCard } from '../base/src/backend/features/gridOperations/moveBoardCard';
import { dispatchRecordClaimRevocation } from 'src/app-hosts/linnya/application/semantic-records/orchestration/recordClaimRevocationEvent';
import { latestPageReviews } from '../base/src/backend/features/tasks/reviews';
import { mainLine } from '../base/src/backend/features/tasks/functions/taskRules';
import { withActionActor } from 'src/domains/action-ledger';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { pasteCells } from '../base/src/backend/features/gridOperations/paste';
import { handleTaskRequest } from '../base/src/backend/adapters/taskIpc';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { previewColumnType } from '../base/src/backend/features/columnManagement/manageColumns';

import type { ViewChange } from '../base/src/shared/features/baseDocument/layout';
import type { BaseColumnOption } from '../base/src/shared/definitions/columnOperations';
import { createdRowsReceipt } from './fixtures/baseCsvImport';
import { taskTable as tasks } from './fixtures/baseTaskTable';

it('checks a real task against prerequisites, deliverable occupancy and conversation ownership without stealing an inactive claim', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { table, records, roles: r, cli, seed } = p;
  const prereq = seed({ [r.status]: p.todo }),
    candidate = seed({
      [r.status]: p.todo,
      [r.prerequisites]: { kind: 'relation', targets: [{ kind: 'record', id: prereq }] },
    });
  const claim = (id: string, who = 'editor') =>
    cli(['task', 'claim', table, id, String(records.read(id)?.revision), 'attempt'], who);
  // 说明里带前置的标题、行 ID 和当前状态，Agent 不用再逐条读行。
  expect(await claim(candidate)).toMatchObject({
    code: 'prerequisites_incomplete',
    message: expect.stringContaining(`（${prereq}）当前「排队」`),
  });
  const set = (id: string, field: string, value: SemanticRecordValue) => {
    const row = records.read(id);
    assert(row);
    assert(
      records.write({
        kind: 'set',
        id,
        expectedRevision: row.revision,
        cells: { [field]: { value } },
      }).kind === 'written'
    );
  };
  set(prereq, r.status, p.done);
  const destTag = readLayout(p.db, p.otherId).tableTagId;
  assert(destTag);
  const layer = createHostSemanticLayer(p.db);
  layer.tagObject(
    { projectId: p.projectId, ref: { kind: 'document', id: p.otherId }, expectedRevision: 0 },
    [destTag]
  );
  const output = { kind: 'relation', targets: [{ kind: 'document', id: p.otherId }] } as const;
  set(candidate, r.outputs, output);
  const active = seed({ [r.status]: p.doing, [r.outputs]: output });
  expect(await claim(candidate)).toMatchObject({
    code: 'output_busy',
    message: expect.stringContaining(active),
  });
  // 经宿主自身入口建立已领取的 SQLite 事实。插件读该行，不能借测试装配取得领取写权限。
  const owner = {
    kind: 'run',
    runId: 'r',
    rootRunId: 'r',
    parentRunId: null,
    toolCallId: null,
    conversationId: 'editor',
  } as const;
  withActionActor(owner, () =>
    layer.setRecordClaim(
      { projectId: p.projectId, ref: { kind: 'record', id: active }, expectedRevision: 1 },
      true
    )
  );
  expect(await cli(['task', 'mine'], 'other')).toMatchObject({ result: [] });
  expect(await claim(active, 'other')).toMatchObject({ code: 'already_claimed' });
  expect(
    await cli(['task', 'submit', table, active, '2', 'send', '已补完章节'], 'other')
  ).toMatchObject({ code: 'not_claimant' });
  // 别的对话领着的行：交期等任务角色要等领取结束，任务说明可以补。
  expect(
    await cli(['write', 'set', table, active, '2', r.due, '"2026-12-31"'], 'other')
  ).toMatchObject({ code: 'already_claimed', failure: { fieldId: r.due } });
  expect(
    await cli(['write', 'set', table, active, '2', r.instructions, '"补充：第三节改写"'], 'other')
  ).toMatchObject({ ok: true });
  // 领取者手里的说明已经过时：交付按版本挡下，说明要先重读，带新版本再交一次就过。
  expect(await cli(['task', 'submit', table, active, '2', 'send', '已补完章节'])).toMatchObject({
    code: 'revision_conflict',
    message: expect.stringContaining('任务内容已更新。请使用 read row'),
  });
  expect(await cli(['task', 'submit', table, active, '3', 'send', '已补完章节'])).toMatchObject({
    ok: true,
  });
  const fresh = seed({ [r.status]: p.todo });
  expect(await cli(['task', 'submit', table, fresh, '1', 'x', '已完成'])).toMatchObject({
    code: 'claim_revoked',
  });
  expect(await claim(fresh)).toMatchObject({ ok: true });
  expect(await cli(['task', 'release', table, fresh, '3', 'release'])).toMatchObject({ ok: true });
  expect(records.read(fresh)).toMatchObject({
    claimedByConversationId: null,
    values: { [r.status]: p.todo },
  });
  expect(await claim(fresh, 'other')).toMatchObject({ ok: true });
});

it('applies task ownership and todo defaults to CLI linked-row creation in the same transaction', async ({ onTestFinished }) => {
  const p = await tasks();
  onTestFinished(p.close);
  const id = p.seed({ [p.roles.status]: p.todo });
  const claim = await p.cli(['task', 'claim', p.table, id, String(p.records.read(id)?.revision), 'claim-link'], 'owner');
  expect(claim.ok).toBe(true);
  const revision = p.records.read(id)?.revision;
  // 使用自关联字段，目标行也是任务。先验证会话隔离，随后由领取者创建并核对目标初态。
  const args = ['write', 'link-new', p.table, id, String(revision), p.roles.prerequisites, p.table, '关联任务'];
  expect(await p.cli(args, 'other')).toMatchObject({ ok: false, code: 'already_claimed' });
  expect(p.records.count({ containerId: p.table }).total).toBe(1);
  expect(p.records.read(id)?.revision).toBe(revision);
  const success = await p.cli(args, 'owner');
  expect(success.ok).toBe(true);
  const { targetRowId } = z.object({ targetRowId: z.string() }).parse(success.result);
  expect(p.records.read(targetRowId)?.values[p.roles.status]).toBe(p.todo);
});

it('preserves the inactivity timestamp when the owning conversation lists its tasks', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { records, cli } = p;
  const active = p.seed({ [p.roles.status]: p.todo });
  expect(await cli(['task', 'claim', p.table, active, '1', 'begin'])).toMatchObject({ ok: true });
  const time = records.read(active)?.lastActivityAt;
  assert(typeof time === 'number');
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
  vi.setSystemTime(time + 90 * 60_000);
  expect(await cli(['task', 'mine'])).toMatchObject({
    result: [{ rowId: active, claimedByConversationId: 'editor', lastActivityAt: time }],
  });
});

it('reviews only from the authenticated user entry, replays receipts and returns work to its assignee', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { table, roles: r, records, cli, ui, seed } = p;
  const rowId = seed({
    [r.status]: p.review,
    [r.assignee]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
  });
  const ready = seed({ [r.status]: p.review });
  expect(await cli(['task', 'waiting'])).toMatchObject({
    result: expect.arrayContaining([expect.objectContaining({ rowId })]),
  });
  expect(await cli(['task', 'approve', table, rowId, '1', 'review'])).toMatchObject({
    code: 'user_interface_required',
  });
  const request = { action: 'return', table, rowId, revision: 1, key: 'r1', note: '请核对引文' };
  const returned = ui(request);
  expect(returned).toMatchObject({ ok: true, result: { action: 'return', version: 2 } });
  expect(ui(request)).toEqual(returned);
  expect(ui({ ...request, note: '另一份意见' })).toMatchObject({ code: 'idempotency_conflict' });
  expect(records.read(rowId)).toMatchObject({ revision: 2, values: { [r.status]: p.todo } });
  expect(ui({ action: 'approve', table, rowId: ready, revision: 1, key: 'r2' })).toMatchObject({
    ok: true,
    result: { version: 2 },
  });
  expect(records.read(ready)?.values[r.status]).toBe(p.done);
  expect(await cli(['task', 'waiting'])).toMatchObject({
    result: [{ rowId, lastReview: { action: 'return', note: '请核对引文' } }],
  });
  expect(ui({ action: 'waiting', projectId: 'unrelated' })).toEqual({ ok: true, result: [] });
  expect(await cli(['task', 'list', p.otherId])).toMatchObject({ code: 'not_task_table' });
  expect(await cli(['task', 'list', table])).toMatchObject({ result: [] });
  const { readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  expect(readManagementWindow(p.db, p.projectId, records, 'waiting', 0, 1)).toMatchObject({
    total: 1,
    rows: [{ rowId, note: '请核对引文' }],
  });
  const priorities = p.layout().columns.find(c => c.columnId === r.priority)?.options;
  assert(priorities);
  const early = seed({ [r.status]: p.todo, [r.priority]: priorities[0].id, [r.due]: '2026-12-01' });
  seed({ [r.status]: p.todo, [r.priority]: priorities[1].id, [r.due]: '2026-11-01' });
  seed({ [r.status]: p.todo, [r.priority]: priorities[0].id, [r.due]: '2026-12-05' });
  editLayout(p.db, p.projectId, table, p.layout().revision, {
    kind: 'add',
    view: {
      id: 'later',
      name: '后续交期',
      type: 'grid',
      visibleColumns: [{ columnId: r.due }],
      rowHeight: 36,
      filter: { kind: 'all', terms: [{ kind: 'gt', fieldId: r.due, value: '2026-12-02' }] },
      order: { hasSort: false, sorts: [] },
      group: null,
    },
  });
  expect(await cli(['task', 'next', table, '--view', 'later'])).toMatchObject({
    result: { roles: { due: '2026-12-05' } },
  });
  const targeted = seed({
    [r.status]: p.todo,
    [r.assignee]: { kind: 'actor', actor: { kind: 'external' } },
  });
  expect(await cli(['task', 'next', table])).toMatchObject({ result: { rowId: early } });
  expect(await cli(['task', 'next', table], 'external-conversation', true)).toMatchObject({
    result: { rowId: targeted },
  });
});

it('requires an authenticated reviewer and rejects an incompatible task column without disabling pending work', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const rowId = p.seed({ [p.roles.status]: p.review });
  const request = { action: 'approve', table: p.table, rowId, revision: 1, key: 'audit' };
  expect(
    handleTaskRequest(p.db, createBaseRows(), { rendererSessionId: 'reviewer' }, request)
  ).toMatchObject({ ok: false, code: 'user_interface_required' });
  const before = p.layout().revision;
  expect(
    changeColumn(p.db, p.projectId, {
      containerId: p.table,
      expectedLayoutRevision: before,
      kind:'create', name:'错误列', type:'text', taskRole:'assignee', viewId:null,
    })
  ).toMatchObject({ ok: false, code: 'invalid_task_roles' });
  expect(p.layout().revision).toBe(before);
  expect(p.ui({ action: 'waiting', projectId: p.projectId })).toMatchObject({
    result: [{ rowId }],
  });
  expect(p.ui({ ...request, revision: 0 })).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(p.ui(request)).toMatchObject({ ok: true, result: { version: 2 } });
  // 其他记录客户端可以独立于状态列领行，审核不能遗留已完成但仍被占用的任务。
  const occupied = p.seed({ [p.roles.status]: p.review });
  withActionActor(
    {
      kind: 'run',
      conversationId: 'editor',
      runId: 'r',
      rootRunId: 'r',
      parentRunId: null,
      toolCallId: null,
    },
    () =>
      expect(p.records.write({ kind: 'claim', id: occupied, expectedRevision: 1 }).kind).toBe(
        'written'
      )
  );
  expect(p.ui({ ...request, rowId: occupied, revision: 2, key: 'occupied' })).toMatchObject({
    code: 'already_claimed',
  });
  expect(p.records.read(occupied)).toMatchObject({
    revision: 2,
    claimedByConversationId: 'editor',
    values: { [p.roles.status]: p.review },
  });
});

it('serializes competing task commands, rolls back a rejected host claim, and keeps delivery and review receipts through a second claim', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { table, records, cli, ui, roles: r } = p;
  const row = p.seed({ [r.status]: p.todo });
  const fields = (action: string, version: number, key: string, note?: string) => [
    'task',
    action,
    table,
    row,
    String(version),
    key,
    ...(note ? [note] : []),
  ];
  // 给足插件侧身份，只让宿主因缺少真实调用者拒绝领取。失败后待办状态和幂等键都要可复用。
  expect(() =>
    actOnTask(
      p.db,
      p.projectId,
      p.rowsFor(p.db, p.projectId).access,
      table,
      { kind: 'agent', conversationId: 'candidate-a', line: mainLine },
      { action: 'claim', rowId: row, revision: 1, key: 'first', note: '' }
    )
  ).toThrow('未能登记领取对话');
  expect(records.read(row)).toMatchObject({
    revision: 1,
    claimedByConversationId: null,
    values: { [r.status]: p.todo },
  });
  const callers = ['candidate-a', 'candidate-b', 'candidate-c'];
  const candidates = await Promise.all(callers.map(who => cli(['task', 'next', table], who)));
  for (const next of candidates) expect(next).toMatchObject({ result: { rowId: row, version: 1 } });
  const first = fields('claim', 1, 'first');
  const attempts = await Promise.all(callers.map(who => cli(first, who)));
  const winner = callers[attempts.findIndex(a => a.ok)];
  expect(attempts.filter(a => a.ok)).toHaveLength(1);
  expect(attempts.filter(a => !a.ok).map(a => a.code)).toEqual([
    'already_claimed',
    'already_claimed',
  ]);
  const read = () => {
    const result = records.read(row);
    assert(result);
    return result;
  };
  expect(read()).toMatchObject({
    claimedByConversationId: winner,
    values: { [r.status]: p.doing },
    lastActivityAt: expect.any(Number),
  });
  const submit = fields('submit', read().revision, 'delivery', '交付第一稿');
  expect(
    await cli(
      submit,
      callers.find(who => who !== winner)
    )
  ).toMatchObject({ code: 'not_claimant' });
  expect(await cli(submit, winner)).toMatchObject({
    ok: true,
    result: { action: 'submit', note: '交付第一稿' },
  });
  expect(await cli(['task', 'waiting'])).toMatchObject({
    result: [{ rowId: row, submissionNote: '交付第一稿' }],
  });
  expect(read()).toMatchObject({ claimedByConversationId: null, values: { [r.status]: p.review } });
  expect(
    ui({
      action: 'return',
      table,
      rowId: row,
      revision: read().revision,
      key: 'review-1',
      note: '请补原始出处',
    })
  ).toMatchObject({ ok: true });
  const back = await cli(fields('claim', read().revision, 'second'), winner);
  expect(back).toMatchObject({ ok: true, result: { returnNote: '请补原始出处', returnNoteAuthorLabel: '用户' } });
  const second = fields('submit', read().revision, 'resubmit', '原始出处已补齐');
  const sent = await cli(second, winner);
  expect(sent.ok).toBe(true);
  expect(
    ui({ action: 'approve', table, rowId: row, revision: read().revision, key: 'review-2' })
  ).toMatchObject({ ok: true });
  const final = read();
  expect(final.values[r.status]).toBe(p.done);
  expect(await cli(second, winner)).toEqual(sent);
  expect(await cli([...second.slice(0, -1), '换一份说明'], winner)).toMatchObject({
    code: 'idempotency_conflict',
  });
  const history = () => ui({ action: 'notes', table, rowId: row });
  expect(history()).toMatchObject({
    ok: true,
    result: [
      { kind: 'submit', note: '原始出处已补齐', createdAt: expect.any(Number) },
      { kind: 'return', note: '请补原始出处', createdAt: expect.any(Number) },
      { kind: 'submit', note: '交付第一稿', createdAt: expect.any(Number) },
    ],
  });
  expect(ui({ action: 'notes', table, rowId: p.seed({ [r.status]: p.todo }) })).toEqual({
    ok: true,
    result: [],
  });
  expect(ui({ action: 'notes', table, rowId: 'missing' })).toMatchObject({
    ok: false,
    code: 'record_unavailable',
  });
  expect(await cli(first, winner)).toEqual(attempts.find(a => a.ok));
  expect(read()).toEqual(final);
  expect(await cli(['task', 'waiting'])).toMatchObject({ result: [] });
});

it('matches a named assignee using the registered agent of the current run', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  p.db
    .prepare(
      'INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES(?,?,1,1)'
    )
    .run('owner', p.projectId);
  p.db
    .prepare(
      "INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id) VALUES(?,?,'agent','running',1,?)"
    )
    .run('run-owner', 'owner', 'default');
  const row = p.seed({
    [p.roles.status]: p.todo,
    [p.roles.assignee]: { kind: 'actor', actor: { kind: 'agent', id: 'default' } },
  });
  const claim = ['task', 'claim', p.table, row, '1', 'start'];
  expect(await p.cli(claim, 'default')).toMatchObject({ code: 'assignee_mismatch' });
  expect(await p.cli(claim, 'owner')).toMatchObject({ ok: true, result: { action: 'claim' } });
  const directory = await import('@plugin/backend/projectReadRuntime');
  const { readProjectAgents } = await import('src/app-hosts/linnya/application/project-agents');
  const list = vi
    .spyOn(directory, 'listProjectAgents')
    .mockImplementation(id => readProjectAgents(p.db, id));
  onTestFinished(() => list.mockRestore());
  const name = directory.listProjectAgents(p.projectId).find(a => a.id === 'default')?.displayName;
  expect(name).toBeTruthy();
  const page = await p.rowsFor(p.db, p.projectId, true).source.readWindow({
    containerId: p.table,
    sorts: [],
    columnIds: [],
    window: { kind: 'range', start: 0, limit: 1 },
  });
  const { createTaskPort } = await import('../base/src/renderer/features/rowWindowTransport/tasks');
  const gridTasks = createTaskPort(200, { projectId: p.projectId, statusId: p.roles.status });
  gridTasks.accept(page);
  expect(
    gridTasks.port.getRowState({ rowId: row, version: page.rows[0].version, cells: {} })
  ).toMatchObject({ claimantLabel: name, claimedByOther: true });
  const edit = {
    containerId: p.table,
    rowId: row,
    columnId: p.roles.status,
    expectedVersion: page.rows[0].version,
    value: p.done,
  };
  expect(gridTasks.revocationProject(edit)).toBe(p.projectId);
  expect(
    await p.cli(['task', 'release', p.table, row, String(edit.expectedVersion), 'pause', '下次继续'], 'owner')
  ).toMatchObject({ ok: true, result: { authorLabel: name } });
  expect(p.ui({ action: 'notes', table: p.table, rowId: row })).toMatchObject({
    result: [{ kind: 'release', authorKind: 'agent', authorLabel: name }],
  });
  const released = await p.rowsFor(p.db, p.projectId, true).source.readWindow({
    containerId: p.table,
    sorts: [],
    columnIds: [],
    window: { kind: 'range', start: 0, limit: 1 },
  });
  gridTasks.accept(released);
  expect(
    gridTasks.revocationProject({ ...edit, expectedVersion: released.rows[0].version })
  ).toBeUndefined();
  // 没有名称或说明时，目录会把 ID 作为显示名，不应把这个占位值写成署名。
  list.mockReturnValue([{ id: 'default', displayName: 'default', assignable: true }]);
  const unnamed = p.seed({ [p.roles.status]: p.todo });
  expect(
    await p.cli([
      'task',
      'claim',
      p.table,
      unnamed,
      String(p.records.read(unnamed)?.revision),
      'claim-unnamed',
    ], 'owner')
  ).toMatchObject({ ok: true });
  const claimedPage = await p.rowsFor(p.db, p.projectId, true).source.readWindow({
    containerId: p.table,
    sorts: [],
    columnIds: [],
    window: { kind: 'range', start: 0, limit: 10 },
  });
  expect(claimedPage.rows.find(item => item.rowId === unnamed)?.task?.handler).toMatchObject({
    kind: 'claimed',
    agentLabel: null,
  });
  const review = p.seed({ [p.roles.status]: p.review });
  expect(await p.cli(['task', 'return', p.table, review, '1', 'check', '补充资料'], 'owner')).toMatchObject({
    result: { authorLabel: 'owner' },
  });
  expect(p.ui({ action: 'notes', table: p.table, rowId: review })).toMatchObject({
    result: [{ kind: 'return', authorKind: 'agent', authorLabel: null }],
  });
});

it('summarizes active project tables and uses the task inbox for its badge', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { projectManagement } = await import(
    '../base/src/backend/features/projectManagement/overview'
  );
  const review = p.seed({ [p.roles.status]: p.review, [p.roles.instructions]: '核对结尾' });
  p.seed({ [p.roles.status]: p.done });
  // 进行中却没有执行者：只标记，不算等人处理。
  const unclaimed = p.seed({ [p.roles.status]: p.doing });
  const result = projectManagement(p.db, p.projectId, p.records);
  expect(result.tables).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: p.table, total: 3, done: 1, doing: 1, waiting: 1 }),
      expect.objectContaining({ id: p.otherId, total: 0, done: null }),
    ])
  );
  const waitingTasks = result.tasks.filter(t => t.waiting);
  expect(waitingTasks).toEqual([
    expect.objectContaining({ rowId: review, title: '核对结尾', status: '校稿' }),
  ]);
  expect(result.tasks.find(t => t.rowId === unclaimed)?.stranded).toBe('unclaimed');
  const { readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  const at = vi.spyOn(p.records, 'readWindow');
  const window = readManagementWindow(p.db, p.projectId, p.records, 'all', 1, 1);
  expect(window).toEqual({ start: 1, total: 3, rows: result.tasks.slice(1, 2) });
  expect(at.mock.calls.map(([r]) => r.limit)).toEqual([1]);
  const waitingWindow = readManagementWindow(p.db, p.projectId, p.records, 'waiting', 0, 4);
  expect(waitingWindow.total).toBe(1);
  expect(waitingWindow.rows.map(row => row.rowId)).toEqual([review]);
  expect(readManagementWindow(p.db, p.projectId, p.records, 'done', 20, 1)).toEqual({
    start: 1,
    total: 1,
    rows: [],
  });
  expect(readManagementWindow(p.db, 'another-project', p.records, 'all', 0, 4)).toEqual({
    start: 0,
    total: 0,
    rows: [],
  });
});

it('reads a task window spanning two tables in stable table and manual row order', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  p.seed({ [p.roles.status]: p.todo });
  p.seed({ [p.roles.status]: p.done });
  const col = changeColumn(p.db, p.projectId, {
    containerId: p.otherId,
    expectedLayoutRevision: 0,
    kind: 'create',
    viewId: null,
    name: '流程',
    type: 'status', taskRole:'status',
  });
  assert(col.ok);
  for (const key of ['b', 'a'])
    assert.equal(
      p.records.write({
        kind: 'create',
        containerId: p.otherId,
        expectedRevision: 0,
        positionKey: key,
        cells: {},
      }).kind,
      'written'
    );
  const { readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  const page = (start: number, limit: number) =>
    readManagementWindow(p.db, p.projectId, p.records, 'all', start, limit);
  const all = page(0, 4);
  const at = vi.spyOn(p.records, 'readWindow');
  const middle = page(1, 2);
  expect(middle.rows).toEqual(all.rows.slice(1, 3));
  expect(middle.rows.map(r => r.tableId)).toEqual([p.table, p.otherId].sort());
  expect(at.mock.calls.map(([r]) => r.limit)).toEqual([1, 1]);
});

it('projects human review controls even when the status column is hidden', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const id = p.seed({ [p.roles.status]: p.todo });
  const window = () =>
    p.rowsFor(p.db, p.projectId, true).source.readWindow({
      containerId: p.table,
      sorts: [],
      columnIds: [p.roles.instructions],
      window: { kind: 'range', start: 0, limit: 1 },
    });
  expect((await window()).rows[0]).toMatchObject({
    cells: { [p.roles.instructions]: null },
    task: { actions: { reclaim: { visible: false } } },
  });
  for (const action of ['claim', 'release', 'submit']) {
    expect(() => p.ui({ action, table: p.table, rowId: id, revision: 1, key: action })).toThrow();
  }
  expect(await p.cli(['task', 'claim', p.table, id, '1', 'take'])).toMatchObject({ ok: true });
  const owned = (await window()).rows[0];
  expect(owned.task).toMatchObject({
    claimantLabel: 'editor',
    claimedByOther: true,
    actions: {
      reclaim: { visible: true, disabled: false },
      cancel: { visible: true, disabled: false },
    },
  });
  expect(owned.task?.actions).not.toHaveProperty('claim');
  expect(
    await p.cli(['task', 'submit', p.table, id, String(owned.version), 'deliver', '校稿已完成'])
  ).toMatchObject({ ok: true });
  expect((await window()).rows[0].task?.actions.approve).toMatchObject({
    visible: true,
    disabled: false,
  });
});

it('compares output content with the latest submission, preserving replay and both review actions', async ({ onTestFinished }) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { db, projectId, context, table, roles, cli } = p;
  const store = new MarkdownDocumentService(db);
  const tag = readLayout(db, p.otherId).tableTagId;
  assert(tag);
  function write(id: string, text: string) {
    store.updateDocument(id, {
      type: 'doc',
      content: [{
        type: 'rootBlock', attrs: { id: 'paragraph' },
        content: [{ type: 'baseBlock', attrs: { id: 'text' }, content: [{ type: 'text', text }] }],
      }],
    });
  }
  const docs = ['序言', '第一章', '附录'].map(name => {
    const { id } = context.workspaceService.createNode({ type: 'document', name, projectId });
    write(id, name);
    const ref = { kind: 'document', id } as const;
    createHostSemanticLayer(db).tagObject({ projectId, ref, expectedRevision: 0 }, [tag]);
    return ref;
  });
  const rowId = p.seed({
    [roles.status]: p.todo,
    [roles.outputs]: { kind: 'relation', targets: docs.slice(0, 2) },
  });
  const state = async () => (await p.rowsFor(db, projectId, true).source.readWindow({
    containerId: table, sorts: [], columnIds: [roles.status], window: { kind: 'range', start: 0, limit: 1 },
  })).rows[0].task;
  const submit = () => cli(['task', 'submit', table, rowId, '3', 'submit', '初稿已校对']);
  expect(await cli(['task', 'claim', table, rowId, '1', 'begin'])).toMatchObject({ ok: true });
  const first = await submit();
  expect(first).toMatchObject({ result: { outputs: [{ sourceKey: expect.any(String) }, { sourceKey: expect.any(String) }] } });
  context.workspaceService.renameNode(docs[0].id, '前言');
  write(docs[2].id, '另一本书');
  expect((await state())?.reviewOutputs?.changedDocumentIds).toEqual([]);
  write(docs[1].id, '改写第一章');
  expect(await submit()).toEqual(first);
  // 两份产出只改了其中一份时，只报那一份。
  expect((await state())?.reviewOutputs?.changedDocumentIds).toEqual([docs[1].id]);
  write(docs[0].id, '序言二稿');
  // 两份都改了就都报，顺序与交付的产出一致。
  expect((await state())?.reviewOutputs?.changedDocumentIds).toEqual([docs[0].id, docs[1].id]);
  // 模拟没有保留来源版本的早期交付，仍能查看原说明，但不能推断改稿。
  db.prepare(`UPDATE base_task_handoffs SET receipt_json = json_remove(receipt_json,
    '$.outputs[0].sourceKey', '$.outputs[1].sourceKey') WHERE row_id=? AND action='submit'`).run(rowId);
  expect((await state())?.reviewOutputs).toBeUndefined();
  expect(await submit()).toMatchObject({ result: { note: '初稿已校对' } });
  expect(p.ui({ action: 'return', table, rowId, revision: 5, key: 'back', note: '补充说明' })).toMatchObject({ ok: true });
  expect((await state())?.reviewOutputs).toBeUndefined();
  await cli(['task', 'claim', table, rowId, '6', 'again']);
  await cli(['task', 'submit', table, rowId, '8', 'resubmit', '改写了第一章']);
  expect((await state())?.reviewOutputs?.changedDocumentIds).toEqual([]);
  write(docs[0].id, '改写序言');
  expect((await state())?.reviewOutputs?.changedDocumentIds).toEqual([docs[0].id]);
  expect(p.ui({ action: 'approve', table, rowId, revision: 10, key: 'ok' })).toMatchObject({ ok: true });
  expect((await state())?.reviewOutputs).toBeUndefined();
});

it('flags a delivered table for edited cells and columns, but not for how its views are arranged', async ({ onTestFinished }) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { db, projectId, table, roles, cli } = p;
  const output = p.otherId;
  const layout = () => readLayout(db, output);
  const change = (request: { kind: 'create'; name: string; type: 'number' | 'date' } | { kind: 'remove' | 'rename'; columnId: string; name?: string }) => {
    const base = { containerId: output, expectedLayoutRevision: layout().revision };
    const result = changeColumn(db, projectId,
      request.kind === 'create' ? { ...base, viewId: null, ...request }
      : request.kind === 'remove' ? { ...base, kind: 'remove', columnId: request.columnId }
      : { ...base, kind: 'rename', columnId: request.columnId, name: request.name ?? '' });
    assert(result.ok, JSON.stringify(result));
    return result.result.columnId;
  };
  const amount = change({ kind: 'create', name: '金额', type: 'number' });
  const day = change({ kind: 'create', name: '日期', type: 'date' });
  const arrange = (edit: ViewChange) => editLayout(db, projectId, output, layout().revision, edit);
  arrange({
    kind: 'add',
    view: { id: 'list', name: '清单', type: 'grid', visibleColumns: [{ columnId: amount }, { columnId: day }],
      filter: { kind: 'all', terms: [] }, order: { hasSort: false, sorts: [] }, group: null, rowHeight: 36 },
  });
  const line = p.records.write({ kind: 'create', containerId: output, expectedRevision: 0, positionKey: 'a', cells: { [amount]: { value: 10 } } });
  assert(line.kind === 'written');
  const tag = layout().tableTagId;
  assert(tag);
  const ref = { kind: 'document', id: output } as const;
  createHostSemanticLayer(db).tagObject({ projectId, ref, expectedRevision: 0 }, [tag]);

  const rowId = p.seed({ [roles.status]: p.todo, [roles.outputs]: { kind: 'relation', targets: [ref] } });
  let version = 1;
  const run = async (action: 'claim' | 'submit', note?: string) => {
    const reply = await cli(['task', action, table, rowId, String(version), `${action}-${version}`, ...(note ? [note] : [])]);
    expect(reply).toMatchObject({ ok: true });
    version = p.records.read(rowId)?.revision ?? 0;
  };
  const changed = async () => (await p.rowsFor(db, projectId, true).source.readWindow({
    containerId: table, sorts: [], columnIds: [roles.status], window: { kind: 'range', start: 0, limit: 1 },
  })).rows[0].task?.reviewOutputs?.changedDocumentIds;
  /** 退回后重新交付，以当前内容为新的比较依据。 */
  const redeliver = async () => {
    expect(p.ui({ action: 'return', table, rowId, revision: version, key: `back-${version}`, note: '再看一遍' })).toMatchObject({ ok: true });
    version = p.records.read(rowId)?.revision ?? 0;
    await run('claim');
    await run('submit', '已改好');
    expect(await changed()).toEqual([]);
  };
  await run('claim');
  await run('submit', '报价表已填好');
  expect(await changed()).toEqual([]);

  // 列宽、筛选、排序、分组、行高、隐藏列与新视图只影响怎么看，不算改稿。
  const arrangements: readonly Extract<ViewChange, { kind: 'update' }>['patch'][] = [
    { visibleColumns: [{ columnId: amount, width: 320 }, { columnId: day }] },
    { filter: { kind: 'all', terms: [{ kind: 'gt', fieldId: amount, value: 5 }] } },
    { order: { hasSort: true, sorts: [{ columnId: amount, direction: 'desc' }] } },
    { group: { columnId: day, dateUnit: 'month' } },
    { rowHeight: 56, visibleColumns: [{ columnId: amount }] },
  ];
  for (const patch of arrangements) {
    arrange({ kind: 'update', id: 'list', patch });
    expect(await changed()).toEqual([]);
  }
  arrange({ kind: 'duplicate', id: 'list', newId: 'copy', name: '清单副本' });
  expect(await changed()).toEqual([]);

  const written = p.records.write({ kind: 'set', id: line.receipt.id, expectedRevision: line.receipt.revision, cells: { [amount]: { value: 12 } } });
  assert(written.kind === 'written');
  expect(await changed()).toEqual([output]);
  await redeliver();
  const extra = change({ kind: 'create', name: '税额', type: 'number' });
  expect(await changed()).toEqual([output]);
  await redeliver();
  change({ kind: 'remove', columnId: extra });
  expect(await changed()).toEqual([output]);
  await redeliver();
  change({ kind: 'rename', columnId: amount, name: '含税金额' });
  expect(await changed()).toEqual([output]);
  await redeliver();
  const target = { containerId: output, columnId: day, type: 'text' as const };
  const preview = previewColumnType(db, projectId, target);
  assert(preview.ok);
  // 没有值的列改类型不会动单元格，仍要算改过。
  expect(changeColumn(db, projectId, { kind: 'confirm', ...target, expectedLayoutRevision: layout().revision, confirmation: preview.result })).toMatchObject({ ok: true });
  expect(await changed()).toEqual([output]);
});

it('explains why a claimed task blocks the entire paste, including preceding ordinary rows', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const status = p.roles.status;
  const ordinary = p.seed({ [status]: p.todo });
  const claimed = p.seed({ [status]: p.todo });
  expect(await p.cli(['task', 'claim', p.table, claimed, '1', 'start'])).toMatchObject({
    ok: true,
  });

  const receipt = pasteCells(p.db, p.rowsFor(p.db, p.projectId, true), p.table, [
    { rowId: ordinary, columnId: status, expectedVersion: 1, value: p.done },
    { rowId: claimed, columnId: status, expectedVersion: 3, value: p.done },
  ]);
  expect(receipt).toMatchObject({
    ok: false,
    code: 'user_interface_required',
    cells: [
      { rowId: ordinary, columnId: status, code: 'rolled_back' },
      { rowId: claimed, columnId: status, code: 'user_interface_required' },
    ],
  });
  expect(p.records.read(ordinary)).toMatchObject({ revision: 1, values: { [status]: p.todo } });
  expect(p.records.read(claimed)).toMatchObject({
    revision: 3,
    claimedByConversationId: 'editor',
    values: { [status]: p.doing },
  });
});

it('keeps ownership and status together when a person reclaims or edits a task', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  // 领取者 editor 是工作区里的真实对话，Host 才有收通知的对象。
  p.db
    .prepare(
      'INSERT OR IGNORE INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, 1, 1)'
    )
    .run('editor', '写手', p.projectId);
  function notices(id: string) {
    return p.db.prepare<[string], { notice: string }>(
      `SELECT notice FROM conversation_claim_revocation_notices
        WHERE conversation_id = 'editor' AND record_id = ?`
    ).all(id).map((row): unknown => JSON.parse(row.notice));
  }
  const rowId = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第四章' });
  const request = { action: 'reclaim', table: p.table, rowId, revision: 3, key: 'take-back' };
  expect(await p.cli(['task', 'claim', p.table, rowId, '1', 'start'])).toMatchObject({ ok: true });
  expect(p.records.write({ kind: 'release', id: rowId, expectedRevision: 3 })).toMatchObject({
    kind: 'caller_unavailable',
  });
  expect(p.ui(request)).toMatchObject({ ok: false, code: 'user_interface_required' });
  const source = p.rowsFor(p.db, p.projectId, true).source;
  const edit = {
    containerId: p.table,
    rowId,
    expectedVersion: 3,
    columnId: p.roles.status,
    value: p.done,
  };
  expect(await source.writeCell(edit)).toMatchObject({
    ok: false,
    message: 'user_interface_required',
  });
  expect(p.records.read(rowId)).toMatchObject({
    revision: 3,
    claimedByConversationId: 'editor',
    values: { [p.roles.status]: p.doing },
  });
  expect(await p.cli(['task','return',p.table,rowId,'3','audit','再核对'])).toMatchObject({code:'already_claimed'});
  for (const action of ['reclaim', 'approve'])
    expect(
      await p.cli([
        'task',
        action,
        p.table,
        rowId,
        '3',
        'audit',
      ])
    ).toMatchObject({ code: 'user_interface_required' });
  const click = <T>(
    id: string,
    expectedRevision: number,
    apply: () => T,
    claimEnd?: { notice: string; stopActiveRun: boolean }
  ) =>
    withActionActor({ kind: 'user' }, () =>
      dispatchRecordClaimRevocation(
        p.event,
        { projectId: p.projectId, id, expectedRevision, ...claimEnd },
        new AbortController().signal,
        async () => apply()
      )
    );
  expect(await click(rowId, 3, () => p.ui({ ...request, note: '重排任务优先级' }))).toMatchObject({
    ok: true,
    result: { version: 4 },
  });
  expect(p.records.read(rowId)).toMatchObject({
    revision: 4,
    claimedByConversationId: null,
    values: { [p.roles.status]: p.todo },
  });
  expect(latestPageReviews(p.db, p.table, [rowId]).get(rowId)?.note).toBe('重排任务优先级');
  expect(await p.cli(['task', 'submit', p.table, rowId, '3', 'deliver', '提交结果'])).toMatchObject(
    {
      code: 'claim_revoked',
    }
  );
  expect(await p.cli(['task', 'release', p.table, rowId, '3', 'stop'])).toMatchObject({
    code: 'claim_revoked',
  });
  expect(await p.cli(['task', 'release', p.table, rowId, '4', 'stop'], 'other')).toMatchObject({
    code: 'not_claimed',
  });
  expect(await p.cli(['task', 'claim', p.table, rowId, '4', 'accept-again'])).toMatchObject({
    ok: true,
    result: { version: 6 },
  });
  expect(
    await p.cli(['task', 'submit', p.table, rowId, '6', 'new-delivery', '重新领取后交付'])
  ).toMatchObject({ ok: true });
  // 等待送达期间改名，摘要仍应与结束领取时的标题一致。
  const submitted = p.records.read(rowId);
  assert(submitted);
  expect(await source.writeCell({ ...edit, expectedVersion: submitted.revision,
    columnId: p.roles.instructions, value: '新标题' })).toMatchObject({ ok: true });
  expect(notices(rowId)).toMatchObject([{
    attrs: { summary: { key: 'base.grid.task.claimEnd.reclaim', params: { title: '第四章' } } },
  }]);
  const other = p.seed({ [p.roles.status]: p.todo });
  expect(await p.cli(['task', 'claim', p.table, other, '1', 'take-other'])).toMatchObject({
    ok: true,
  });
  const editOther = () =>
    p.rowsFor(p.db, p.projectId, true, p.event).source.writeCell({ ...edit, rowId: other });
  expect(await click(rowId, 3, editOther)).toMatchObject({ ok: false });
  expect(await click(other, 3, editOther)).toMatchObject({ ok: true, result: { version: 4 } });
  expect(p.records.read(other)).toMatchObject({
    claimedByConversationId: null,
    values: { [p.roles.status]: p.done },
  });
  expect(notices(other)).toMatchObject([{
    attrs: { summary: { key: 'base.grid.task.claimEnd.status', params: { title: { key: 'base.detail.untitled' }, status: '定稿' } } },
  }]);
  expect(latestPageReviews(p.db, p.table, [other]).get(other)).toMatchObject({
    action: 'reclaim',
    version: 4,
  });
  const cleared = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '开场' });
  expect(await p.cli(['task', 'claim', p.table, cleared, '1', 'take-cleared'])).toMatchObject({ ok: true });
  expect(await click(cleared, 3, () => p.rowsFor(p.db, p.projectId, true, p.event).source
    .writeCell({ ...edit, rowId: cleared, value: null }))).toMatchObject({ ok: true });
  expect(p.records.read(cleared)?.values[p.roles.status]).toBeUndefined();
  expect(notices(cleared)).toMatchObject([{
    attrs: { summary: { key: 'base.grid.task.claimEnd.cleared', params: { title: '开场' } } },
  }]);
  // 取消任务：同样结束领取，但任务停在取消，原对话交不了也领不回。
  const dropped = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第五章' });
  expect(await p.cli(['task', 'claim', p.table, dropped, '1', 'take-dropped'])).toMatchObject({
    ok: true,
    result: { version: 3 },
  });
  const claimEnd = { notice: claimEndNotice(dropped, { kind: 'cancel' }), stopActiveRun: false };
  expect(
    await click(
      dropped,
      3,
      () =>
        p.ui({ ...request, action: 'cancel', rowId: dropped, revision: 3, key: 'drop', claimEnd }),
      claimEnd
    )
  ).toMatchObject({ ok: true, result: { version: 4 } });
  expect(notices(dropped)).toMatchObject([{
    content: claimEnd.notice,
    attrs: { summary: { key: 'base.grid.task.claimEnd.cancel', params: { title: '第五章' } } },
  }]);
  expect(p.records.read(dropped)).toMatchObject({
    claimedByConversationId: null,
    values: { [p.roles.status]: p.canceled },
  });
  expect(latestPageReviews(p.db, p.table, [dropped]).get(dropped)).toMatchObject({
    action: 'cancel',
    note: '用户已取消任务。',
  });
  expect(
    await p.cli(['task', 'submit', p.table, dropped, '3', 'deliver-dropped', '写完了'])
  ).toMatchObject({ code: 'claim_revoked' });
  expect(await p.cli(['task', 'claim', p.table, dropped, '4', 'retake-dropped'])).toMatchObject({
    code: 'not_todo',
  });
  expect(await p.cli(['task', 'cancel', p.table, dropped, '4', 'agent-cancel'])).toMatchObject({
    code: 'user_interface_required',
  });
  // 看板把进行中的卡片拖到待审核：改值、结束领取、通知与落位一次提交；没有授权的拖动整卡回滚。
  const dragged = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第六章' });
  expect(await p.cli(['task', 'claim', p.table, dragged, '1', 'take-dragged'])).toMatchObject({
    ok: true,
    result: { version: 3 },
  });
  const lane = {
    containerId: p.table,
    rowId: dragged,
    columnId: p.roles.status,
    expectedVersion: 3,
    value: p.review,
    afterRowId: null,
  };
  const runtime = () => p.rowsFor(p.db, p.projectId, true, p.event);
  expect(moveBoardCard(p.db, runtime(), lane)).toMatchObject({ ok: false });
  expect(p.records.read(dragged)).toMatchObject({ revision: 3, claimedByConversationId: 'editor' });
  const dragEnd = {
    notice: claimEndNotice(dragged, { kind: 'status', label: '校稿' }),
    stopActiveRun: true,
  };
  expect(
    await click(
      dragged,
      3,
      () => moveBoardCard(p.db, runtime(), lane, { event: p.event, claimEnd: dragEnd }),
      dragEnd
    )
  ).toMatchObject({ ok: true });
  expect(p.records.read(dragged)).toMatchObject({
    claimedByConversationId: null,
    values: { [p.roles.status]: p.review },
  });
  expect(latestPageReviews(p.db, p.table, [dragged]).get(dragged)?.note).toBe(
    '用户将状态改为「校稿」，领取结束。'
  );
  expect(notices(dragged)).toMatchObject([{
    content: dragEnd.notice,
    attrs: { summary: { key: 'base.grid.task.claimEnd.status', params: { title: '第六章', status: '校稿' } } },
  }]);
  const manual = p.seed({ [p.roles.status]: p.doing });
  expect(p.ui({ ...request, rowId: manual, revision: 1, key: 'manual' })).toMatchObject({
    ok: true,
    result: { version: 2 },
  });
  expect(p.ui({ ...request, rowId: manual, revision: 1, key: 'manual' })).toMatchObject({
    ok: true,
    result: { version: 2 },
  });
  const pending = p.seed({ [p.roles.status]: p.review });
  expect(
    p.ui({ ...request, action: 'return', rowId: pending, revision: 1, note: '  ' })
  ).toMatchObject({ code: 'note_required' });
  expect(p.records.read(pending)?.revision).toBe(1);
});

it('shows project assignees and agent table creators by name and keeps the record write time when a table is renamed', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const directory = await import('@plugin/backend/projectReadRuntime');
  const agents = vi
    .spyOn(directory, 'listProjectAgents')
    .mockReturnValue([{ id: 'default', displayName: '研究助理', assignable: false }]);
  onTestFinished(() => agents.mockRestore());
  const { readManagementTables, readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  const window = () => readManagementWindow(p.db, p.projectId, p.records, 'all', 0, 20).rows;
  const written = () =>
    readManagementTables(p.db, p.projectId, p.records).find(t => t.id === p.table)?.updated;
  expect(written()).toBeNull();
  const human = p.seed({
    [p.roles.assignee]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
    [p.roles.due]: '2027-01-03',
  });
  const agent = p.seed({
    [p.roles.assignee]: { kind: 'actor', actor: { kind: 'agent', id: 'default' } },
  });
  expect(window()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        rowId: human,
        assignee: { label: 'base.creator.user' },
        due: '2027-01-03',
      }),
      expect.objectContaining({ rowId: agent, assignee: '研究助理' }),
    ])
  );
  expect(agents).toHaveBeenCalledExactlyOnceWith(p.projectId);
  const at = written();
  expect(at).toEqual(expect.any(Number));
  p.context.workspaceService.renameNode(p.table, '修改表名.base');
  expect(written()).toBe(at);
  // Agent 建的表按项目目录显示 Agent 的当前名字，不显示内部 ID。
  p.db
    .prepare('UPDATE base_documents SET creator_json=? WHERE node_id=?')
    .run(JSON.stringify({ kind: 'run', agentId: 'default' }), p.table);
  expect(readManagementTables(p.db, p.projectId, p.records).find(t => t.id === p.table)?.creator).toBe(
    '研究助理'
  );
  agents.mockReturnValue([]);
  expect(window().find(row => row.rowId === agent)?.assignee).toEqual({
    label: 'base.management.unknownAssignee',
  });
  expect(readManagementTables(p.db, p.projectId, p.records).find(t => t.id === p.table)?.creator).toBe(
    'base.creator.run'
  );
});

it('duplicates a claimed task into the first todo option without transferring its claim or history', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const id = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '校对初稿' });
  expect(await p.cli(['task', 'claim', p.table, id, '1', 'claim-original'])).toMatchObject({
    ok: true,
  });
  const original = p.records.read(id);
  assert(original);
  const copied = await p.cli(['write', 'duplicate', p.table, id, String(original.revision)]);
  expect(copied.ok).toBe(true);
  const { rowId } = z.object({ rowId: z.string(), version: z.literal(1) }).parse(copied.result);
  expect(p.records.read(rowId)).toMatchObject({
    claimedByConversationId: null,
    lastActivityAt: null,
    values: { [p.roles.status]: p.todo, [p.roles.instructions]: '校对初稿' },
  });
  expect(p.records.read(id)).toEqual(original);
});

it('commits a human status batch and its notices together and reports unsubmitted agent edits', async ({ onTestFinished }) => {
  const p = await tasks();
  onTestFinished(p.close);
  p.db.prepare('INSERT INTO conversations (conversation_id,title,project_id,created_at,last_event_at) VALUES (?,?,?,1,1)').run('editor', '编辑', p.projectId);
  const status = p.roles.status;
  const ids = Array.from({ length: 3 }, () => p.seed({ [status]: p.todo }));
  const runtime = p.rowsFor(p.db, p.projectId, true, p.event);
  const request = {
    containerId: p.table, columnId: status, value: p.done,
    rows: ids.map(rowId => ({ rowId, expectedVersion: 1 })),
  };
  const external = p.seed({ [status]: p.todo });
  expect(await setColumnValues(runtime, {
    ...request, value: p.review, rows: [{ rowId: external, expectedVersion: 1 }],
  }, { kind: 'cli', conversationId: 'editor' })).toMatchObject({
    ok: true, result: [{ rowId: external, version: 2 }], strandedTasks: { doing: 0, review: 1 },
  });
  const held = ids.slice(1);
  for (const id of held) {
    expect(await p.cli(['task', 'claim', p.table, id, '1', id])).toMatchObject({ ok: true });
  }
  expect(await setColumnValues(runtime, request, { kind: 'renderer' })).toMatchObject({
    issues: held.map(rowId => ({ rowId, code: 'revision_conflict' })),
  });
  for (const row of request.rows.slice(1)) row.expectedVersion = 3;
  const targets = held.map(id => ({ id, projectId: p.projectId, expectedRevision: 3, notice: claimEndNotice(id, { kind: 'status', label: '定稿' }), stopActiveRun: false }));
  const claimEnds = Object.fromEntries(targets.map(({ id, notice, stopActiveRun }) => [id, { notice, stopActiveRun }]));
  const apply = (count: number) => withActionActor({ kind: 'user' }, () => dispatchRecordClaimRevocation(
    p.event, targets.slice(0, count), new AbortController().signal,
    () => setColumnValues(runtime, request, { kind: 'renderer', event: p.event, claimEnds })
  ));
  // 第二次收回没有授权，前一条普通改值、第一次收回、通知和审核记录也必须一起撤销。
  expect(await apply(1)).toMatchObject({ ok: false, code: 'user_interface_required', rowId: held[1] });
  expect(ids.map(id => p.records.read(id)?.values[status])).toEqual([p.todo, p.doing, p.doing]);
  expect(latestPageReviews(p.db, p.table, ids).size).toBe(0);
  const notices = () => p.db.prepare('SELECT record_id FROM conversation_claim_revocation_notices').all();
  expect(notices()).toHaveLength(0);
  expect(await apply(2)).toMatchObject({ ok: true, result: [{version: 2}, {version: 4}, {version: 4}] });
  expect(notices()).toHaveLength(2);
  expect(latestPageReviews(p.db, p.table, ids).size).toBe(2);
  for (const id of ids) expect(p.records.read(id)).toMatchObject({ values: { [status]: p.done }, claimedByConversationId: null, lastActivityAt: null });
});

it('hands the claimant readable inputs and outputs: documents with titles and workspace locators, records with their table and fields', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { table, records, roles: r, cli, seed, db, projectId } = p;
  const created = changeColumn(db, projectId, {
    kind: 'create',
    containerId: table,
    expectedLayoutRevision: p.layout().revision,
    viewId: null,
    name: '依据', taskRole:'inputs',
    type: 'relation',
    // 依据不限目标：同一格里既有章纲文档又有人物卡记录，回执两类都要展开。
    anyTarget: true,
  });
  assert(created.ok, JSON.stringify(created));
  const inputs = created.result.columnId;
  const destTag = readLayout(db, p.otherId).tableTagId;
  assert(destTag);
  createHostSemanticLayer(db).tagObject(
    { projectId, ref: { kind: 'document', id: p.otherId }, expectedRevision: 0 },
    [destTag]
  );
  const brief = seed({ [r.status]: p.done, [r.instructions]: '主角在雨夜进城' });
  const task = seed({
    [r.status]: p.todo,
    [inputs]: {
      kind: 'relation',
      targets: [
        { kind: 'document', id: p.otherId },
        { kind: 'record', id: brief },
      ],
    },
    [r.outputs]: { kind: 'relation', targets: [{ kind: 'document', id: p.otherId }] },
  });
  const claim = () =>
    cli(['task', 'claim', table, task, String(records.read(task)?.revision), 'start']);
  const workspaceLocator = expect.stringMatching(/^workspace:\/.+\.base$/u);
  const claimed = await claim();
  // 写手凭回执就能开工：依据行带所在表和各列显示文字（选项给名字），产出文档带标题和地址。
  expect(claimed).toMatchObject({
    ok: true,
    result: {
      inputs: [
        {
          target: { kind: 'document', id: p.otherId },
          state: 'active',
          title: expect.any(String),
          locator: workspaceLocator,
        },
        {
          target: { kind: 'record', id: brief },
          state: 'active',
          title: '主角在雨夜进城',
          table: { id: table, name: expect.any(String), locator: workspaceLocator },
          fields: { 交付环节: '定稿', 提纲: '主角在雨夜进城' },
        },
      ],
      outputs: [
        {
          target: { kind: 'document', id: p.otherId },
          state: 'active',
          title: expect.any(String),
          locator: workspaceLocator,
        },
      ],
    },
  });
  // 同一幂等键重送时回放保存的回执，可读信息不丢。
  expect(await cli(['task', 'claim', table, task, '1', 'start'])).toEqual(claimed);
});

it('explains why task next has no candidate and tells the agent to stop instead of polling', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { table, roles: r, cli, seed } = p;
  expect(await cli(['task', 'next', table])).toMatchObject({
    result: { task: null, reason: expect.stringContaining('本表暂无待办任务'), inProgress: 0 },
  });
  const chapterOne = seed({ [r.status]: p.review, [r.instructions]: '第01章' });
  seed({ [r.status]: p.doing, [r.instructions]: '第03章' });
  seed({
    [r.status]: p.todo,
    [r.instructions]: '第02章',
    [r.prerequisites]: { kind: 'relation', targets: [{ kind: 'record', id: chapterOne }] },
  });
  // 试用里写手拿到 null 后轮询了 6 分钟；现在回执说清卡在哪，并要求结束本轮。
  expect(await cli(['task', 'next', table])).toMatchObject({
    ok: true,
    result: {
      task: null,
      reason:
        '当前暂无可领取的任务。1 条因前置任务未完成或不可用而暂不可领取，1 条进行中，1 条待审核。请结束本轮并向用户说明原因，无需轮询。',
      blocked: {
        prerequisites_incomplete: {
          count: 1,
          example: expect.stringContaining(`「第01章」（${chapterOne}）当前「校稿」`),
        },
      },
      inProgress: 1,
      inReview: 1,
    },
  });
});

it('lets only the claiming subagent deliver within one conversation, makes the main agent take over explicitly and shows who handled the row', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  p.db
    .prepare(
      'INSERT INTO conversations(conversation_id,title,project_id,created_at,last_event_at) VALUES(?,?,?,1,1)'
    )
    .run('editor', '写第二章 · 雨夜进城', p.projectId);
  const row = p.seed({ [p.roles.status]: p.todo });
  const version = () => String(p.records.read(row)?.revision);
  const as = (subrun: string | undefined, ...argv: string[]) =>
    p.cli(['task', ...argv], 'editor', false, subrun);
  const handler = async () =>
    (
      await p.rowsFor(p.db, p.projectId, true).source.readWindow({
        containerId: p.table,
        sorts: [],
        columnIds: [],
        window: { kind: 'range', start: 0, limit: 1 },
      })
    ).rows[0].task?.handler;
  const before = version();
  expect(await as('sub-a', 'claim', p.table, row, before, 'claim-ch2')).toMatchObject({
    ok: true,
    result: { action: 'claim', line: 'sub-a' },
  });
  // 并行的子 Agent 常用同样的键；B 不能借 A 的回执以为自己领到了。
  expect(await as('sub-b', 'claim', p.table, row, before, 'claim-ch2')).toMatchObject({
    code: 'idempotency_conflict',
  });
  expect(await as('sub-b', 'claim', p.table, row, version(), 'claim-b')).toMatchObject({
    code: 'already_claimed',
  });
  // 人在表里看到的是“哪个对话在做”，同名 Agent 靠对话标题区分。
  expect(await handler()).toMatchObject({
    kind: 'claimed',
    agentLabel: null,
    conversationId: 'editor',
    conversationTitle: '写第二章 · 雨夜进城',
    at: expect.any(Number),
  });
  // 另一个子 Agent 和主 Agent 都不能替 A 交付或放弃。
  expect(await as('sub-b', 'submit', p.table, row, version(), 'submit-b', '写完了')).toMatchObject({
    code: 'not_claimant',
  });
  expect(await as(undefined, 'release', p.table, row, version(), 'release-main')).toMatchObject({
    code: 'not_claimant',
    message: expect.stringContaining('task takeover'),
  });
  // 只有主 Agent 能接手；接手不改行版本，重送拿回原回执。
  expect(await as('sub-b', 'takeover', p.table, row, version(), 'takeover-b')).toMatchObject({
    code: 'main_agent_required',
  });
  const held = version();
  const busy = () => p.cli(['task', 'claim', p.table, row, held, 'other-claim'], 'other');
  const claimed = await busy();
  expect(claimed.message).toContain('写第二章 · 雨夜进城');
  const takeover = {
    ok: true,
    result: { action: 'takeover', line: 'main', inputs: [], outputs: [] },
  };
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  try {
    expect(await as(undefined, 'takeover', p.table, row, held, 'takeover-main')).toMatchObject(
      takeover
    );
  } finally {
    later.mockRestore();
  }
  // 同一对话接手时不能把接手时间当成领取时间。
  expect((await busy()).message).toBe(claimed.message);
  expect(version()).toBe(held);
  expect(await as(undefined, 'takeover', p.table, row, held, 'takeover-main')).toMatchObject(
    takeover
  );
  expect(await as(undefined, 'takeover', p.table, row, held, 'takeover-again')).toMatchObject({
    code: 'not_held_by_subagent',
  });
  // A 回来也交不了；主 Agent 交付后，行显示最近一次交付的对话。
  expect(await as('sub-a', 'submit', p.table, row, held, 'submit-a', '写完了')).toMatchObject({
    code: 'not_claimant',
  });
  expect(
    await as(undefined, 'submit', p.table, row, held, 'submit-main', '主 Agent 收尾')
  ).toMatchObject({ ok: true, result: { action: 'submit' } });
  expect(await handler()).toMatchObject({
    kind: 'delivered',
    conversationId: 'editor',
    conversationTitle: '写第二章 · 雨夜进城',
  });
  // 对话转到别的项目后，这里不再给它的标题。
  p.db.prepare('UPDATE conversations SET project_id = NULL').run();
  expect(await handler()).toMatchObject({ kind: 'delivered', conversationTitle: null });
});

// 同一类别常有几个选项（待分诊、可开工）；释放、退回若一律退到类别第一项，分诊结果就被冲掉了。
it('returns released and returned tasks to the todo option they were claimed from', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const statusOptions = () => p.layout().columns.find(c => c.columnId === p.roles.status)?.options ?? [];
  const setOptions = (options: readonly BaseColumnOption[]) => {
    const res = changeColumn(p.db, p.projectId, {
      kind: 'options',
      containerId: p.table,
      expectedLayoutRevision: p.layout().revision,
      columnId: p.roles.status,
      options,
    });
    assert(res.ok, JSON.stringify(res));
  };
  const [first, ...rest] = statusOptions();
  assert(first);
  setOptions([first, { name: '可开工', category: 'todo' }, ...rest]);
  const ready = statusOptions().find(o => o.name === '可开工')?.id;
  assert(ready);
  const version = z.object({ result: z.object({ version: z.number() }) });
  const act = async (argv: string[]) => version.parse(await p.cli(argv)).result.version;

  const rowId = p.seed({ [p.roles.status]: ready });
  let rev = await act(['task', 'claim', p.table, rowId, '1', 'claim-1']);
  rev = await act(['task', 'release', p.table, rowId, String(rev), 'release-1']);
  expect(p.records.read(rowId)?.values[p.roles.status]).toBe(ready);

  rev = await act(['task', 'claim', p.table, rowId, String(rev), 'claim-2']);
  rev = await act(['task', 'submit', p.table, rowId, String(rev), 'submit-2', '初稿']);
  expect(
    p.ui({ action: 'return', table: p.table, rowId, revision: rev, key: 'return-2', note: '补引文' })
  ).toMatchObject({ ok: true });
  expect(p.records.read(rowId)?.values[p.roles.status]).toBe(ready);

  // 领取期间“可开工”被删掉：没有原选项可回，才退到待办类别的第一项。
  rev = p.records.read(rowId)?.revision ?? 0;
  rev = await act(['task', 'claim', p.table, rowId, String(rev), 'claim-3']);
  setOptions(statusOptions().filter(o => o.id !== ready));
  await act(['task', 'release', p.table, rowId, String(rev), 'release-3']);
  expect(p.records.read(rowId)?.values[p.roles.status]).toBe(p.todo);
});

// 没有类别的状态选项（例如“暂停”）不是待办：项目管理页不能把这些行归进待办，也不能让它们无处可找。
it('lists rows whose status option has no category under the other filter only', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const options = p.layout().columns.find(c => c.columnId === p.roles.status)?.options ?? [];
  const changed = changeColumn(p.db, p.projectId, {
    kind: 'options',
    containerId: p.table,
    expectedLayoutRevision: p.layout().revision,
    columnId: p.roles.status,
    options: [...options, { name: '暂停' }],
  });
  assert(changed.ok, JSON.stringify(changed));
  const paused = p.layout().columns.find(c => c.columnId === p.roles.status)?.options?.at(-1)?.id;
  assert(paused);
  const pausedRow = p.seed({ [p.roles.status]: paused, [p.roles.instructions]: '等供应商回复' });
  const todoRow = p.seed({ [p.roles.status]: p.todo });
  const { readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  const read = (filter: 'other' | 'todo') =>
    readManagementWindow(p.db, p.projectId, p.records, filter, 0, 10);
  expect(read('other')).toMatchObject({
    total: 1,
    rows: [{ rowId: pausedRow, title: '等供应商回复', status: '暂停', category: '' }],
  });
  expect(read('todo')).toMatchObject({ total: 1, rows: [{ rowId: todoRow }] });
});

// Agent 导入任务表时，预检要报出导入会撞上的任务规则，并指明行和列；预检说没问题，导入就不该在第一行失败。
it('preflights an agent CSV import with the same task rules the import enforces', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { importCsv, previewCsv } = await import('../base/src/backend/features/csv/importView');
  const runtime = p.rowsFor(p.db, p.projectId);
  const agent = { db: p.db, project: p.projectId, conversationId: 'editor' };
  // 人把交期设为不允许 Agent 编辑。
  const locked = changeColumn(p.db, p.projectId, {
    kind: 'agentAccess',
    containerId: p.table,
    columnId: p.roles.due,
    expectedLayoutRevision: p.layout().revision,
    agentEditable: false,
  });
  assert(locked.ok, JSON.stringify(locked));
  const text = ['提纲,交期,交付环节', '第一章,,排队', '第二章,2026-12-30,写作中', '第三章,,写作中', '第四章,,'].join('\n');
  expect(previewCsv(p.db, p.projectId, runtime, p.table, text, {}, agent)).toMatchObject({
    invalidCells: 1,
    strandedTasks: { doing: 1, review: 0 },
    issues: [
      { row: 3, column: '交期', value: '2026-12-30', code: 'agent_edit_disabled', reason: expect.stringContaining('不允许 Agent 编辑') },
    ],
  });
  // 界面上的人导入不受任务规则限制。
  expect(previewCsv(p.db, p.projectId, runtime, p.table, text)).toMatchObject({ invalidCells: 0 });
  const request = {
    containerId: p.table,
    createColumns: [],
    expectedRevision: p.layout().revision,
    text,
  };
  expect(await importCsv(p.db, p.projectId, runtime, { ...request, key: 'strict' }, undefined, agent)).toMatchObject({
    ok: false,
    committed: 0,
    failedRow: 3,
    message: expect.stringContaining('CSV 列「交期」'),
  });
  const skipped = await importCsv(
    p.db,
    p.projectId,
    runtime,
    { ...request, key: 'skip', skipInvalidRows: true },
    undefined,
    agent
  );
  expect(skipped).toMatchObject({ ok: true, committed: 3, skipped: [{ row: 3 }], strandedTasks: { doing: 1, review: 0 } });
  // 回执按文件行号给出新行 ID，导入后建关联不用再整表读。
  const { created } = createdRowsReceipt.parse(skipped);
  expect(created.map(({ row }) => row)).toEqual([2, 4, 5]);
  expect(created.map(({ id }) => p.records.read(id)?.values[p.roles.instructions])).toEqual([
    '第一章',
    '第三章',
    '第四章',
  ]);
  // 严格导入零行失败，不占用幂等键；只有跳过坏行的那次留下了导入记录。
  expect(
    p.db.prepare('SELECT intent FROM base_csv_imports WHERE table_id=?').all(p.table)
  ).toEqual([{ intent: 'skip' }]);
  const { readManagementWindow } = await import(
    '../base/src/backend/features/projectManagement/taskWindow'
  );
  // 状态留空的第四章照常取待办默认值。
  expect(readManagementWindow(p.db, p.projectId, p.records, 'todo', 0, 10)).toMatchObject({
    total: 2,
    rows: [{ title: '第一章' }, { title: '第四章' }],
  });
});

// 状态列更改为任务状态时，须提示缺少领取或交付的行数。
it('reports rows left in progress without a claimant or in review without a delivery when a status column becomes a task column', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const rebind = (status: string | null) => {
    const target = {containerId:p.table,columnId:p.roles.status,type:'status' as const,...(status && {taskRole:'status' as const})};
    const preview = previewColumnType(p.db,p.projectId,target);
    if (!preview.ok) return preview;
    return changeColumn(p.db,p.projectId,{kind:'confirm', ...target,expectedLayoutRevision:p.layout().revision,confirmation:preview.result});
  };
  expect(rebind(null)).toMatchObject({ ok: true });
  p.seed({ [p.roles.status]: p.doing });
  p.seed({ [p.roles.status]: p.review });
  // 负责人是用户时本人执行，不算无人领取或无交付。
  const me = { kind: 'actor', actor: { kind: 'user', id: 'local' } } as const;
  p.seed({ [p.roles.status]: p.doing, [p.roles.assignee]: me });
  p.seed({ [p.roles.status]: p.review, [p.roles.assignee]: me });
  p.seed({ [p.roles.status]: p.todo });
  const delivered = p.seed({ [p.roles.status]: p.todo });
  const rebound = rebind(p.roles.status);
  assert(rebound.ok, JSON.stringify(rebound));
  expect(rebound.result).toMatchObject({ strandedTasks: { doing: 1, review: 1 } });
  // 正常流程留下的进行中、待审核不算。
  expect(await p.cli(['task', 'claim', p.table, delivered, '1', 'claim'])).toMatchObject({ ok: true });
  expect(await p.cli(['task', 'submit', p.table, delivered, '3', 'submit', '完成'])).toMatchObject({
    ok: true,
  });
  const claimed = p.seed({ [p.roles.status]: p.todo });
  expect(await p.cli(['task', 'claim', p.table, claimed, '1', 'claim-2'])).toMatchObject({ ok: true });
  expect(rebind(null)).toMatchObject({ ok:false,code:'task_status_claimed',claimedCount:1 });
  expect(await p.cli(['task','release',p.table,claimed,'3','release-2'])).toMatchObject({ok:true});
  expect(rebind(null)).toMatchObject({ ok: true });
  const again = rebind(p.roles.status);
  assert(again.ok);
  expect(again.result).toMatchObject({ strandedTasks: { doing: 1, review: 1 } });
});

// 任务列表要让 Agent 不再读行就知道是哪件事，又不能被几千字的说明撑满上下文。
it('lists tasks with their titles and option names and shortens long titles and instructions', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const priorities = p.layout().columns.find(c => c.columnId === p.roles.priority)?.options;
  assert(priorities?.[0]);
  const long = '序'.repeat(400);
  const rowId = p.seed({
    [p.roles.status]: p.todo,
    [p.roles.instructions]: long,
    [p.roles.priority]: priorities[0].id,
  });
  const listed = z
    .object({ result: z.array(z.object({ rowId: z.string(), roles: z.record(z.string(), z.unknown()) }).passthrough()) })
    .parse(await p.cli(['task', 'list', p.table]));
  expect(listed.result).toMatchObject([
    // 这张表的标题列就是说明列：标题给前 200 字，说明给前 300 字，结尾同一个截断标记。
    { rowId, title: `${'序'.repeat(200)}…（已截断）`, statusName: '排队', priorityName: '紧急' },
  ]);
  const instructions = listed.result[0].roles.instructions;
  expect(instructions).toBe(`${'序'.repeat(300)}…（已截断）`);
  expect(listed.result[0].roles.status).toBe(p.todo);
  const readMore = expect.stringContaining(`linnya-base read row ${p.table} ${rowId}`);
  expect(await p.cli(['task', 'next', p.table])).toMatchObject({
    result: { title: readMore, roles: { instructions: readMore } },
  });
  expect(await p.cli(['read', 'row', p.table, rowId])).toMatchObject({
    result: { cells: { [p.roles.instructions]: long } },
  });
});

// 优先级、到期不再写死只能人设：允许编辑时 Agent 可以写，人关掉这一列的权限后报出列名。
it('lets an agent set priority until a person turns off agent editing for that column', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const priorities = p.layout().columns.find(c => c.columnId === p.roles.priority)?.options;
  assert(priorities?.[1]);
  const rowId = p.seed({ [p.roles.status]: p.todo, [p.roles.instructions]: '第七章' });
  const urgent = JSON.stringify(priorities[0].id);
  expect(await p.cli(['write', 'set', p.table, rowId, '1', p.roles.priority, urgent])).toMatchObject({
    ok: true,
  });
  const locked = changeColumn(p.db, p.projectId, {
    kind: 'agentAccess',
    containerId: p.table,
    columnId: p.roles.priority,
    expectedLayoutRevision: p.layout().revision,
    agentEditable: false,
  });
  assert(locked.ok, JSON.stringify(locked));
  const normal = JSON.stringify(priorities[1].id);
  expect(await p.cli(['write', 'set', p.table, rowId, '2', p.roles.priority, normal])).toMatchObject({
    ok: false,
    code: 'agent_edit_disabled',
    message: expect.stringContaining('列“级别”不允许 Agent 编辑，请由用户在界面中修改'),
    failure: { kind: 'agent_edit_disabled', fieldId: p.roles.priority },
  });
});

// 外部命令由宿主会话代跑，会话的 Agent ID 不是干活的一方；按它取名会把 Claude Code 显示成宿主 Agent。
it('shows who really executed a task when a conversation is shared by a terminal and a managed agent', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const agents = await import('@plugin/backend/projectReadRuntime');
  const list = vi
    .spyOn(agents, 'listProjectAgents')
    .mockReturnValue([{ id: 'default', displayName: 'Linnya Agent', assignable: true }]);
  onTestFinished(() => list.mockRestore());
  p.db
    .prepare('INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES(?,?,1,1)')
    .run('shared', p.projectId);
  p.db
    .prepare(
      "INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id) VALUES('run-shared','shared','agent','running',1,'default')"
    )
    .run();
  const row = p.seed({ [p.roles.status]: p.todo });
  let attempt = 0;
  const run = (action: string, external: boolean | 'unnamed', ...note: string[]) =>
    p.cli(
      ['task', action, p.table, row, String(p.records.read(row)?.revision), `step-${++attempt}`, ...note],
      'shared',
      external
    );
  const handler = async () =>
    (
      await p.rowsFor(p.db, p.projectId, true).source.readWindow({
        containerId: p.table,
        sorts: [],
        columnIds: [],
        window: { kind: 'range', start: 0, limit: 1 },
      })
    ).rows[0].task?.handler;
  expect(await run('claim', true)).toMatchObject({ ok: true });
  expect(await handler()).toMatchObject({ kind: 'claimed', agentLabel: '编辑' });
  expect(
    await p.cli(['task', 'claim', p.table, row, String(p.records.read(row)?.revision), 'late'], 'other')
  ).toMatchObject({ code: 'already_claimed', message: expect.stringContaining('中的 编辑 ') });
  expect(await run('submit', true, '初稿')).toMatchObject({ ok: true });
  expect(await handler()).toMatchObject({ kind: 'delivered', agentLabel: '编辑' });
  expect(p.ui({ action: 'return', table: p.table, rowId: row, revision: p.records.read(row)?.revision, key: 'back', note: '补出处' })).toMatchObject({ ok: true });
  // 终端领取、对话里的 Agent 接着做完并交付：交付者是后者。
  expect(await run('claim', true)).toMatchObject({ ok: true });
  expect(await run('submit', false, '补好了')).toMatchObject({ ok: true });
  expect(await handler()).toMatchObject({ kind: 'delivered', agentLabel: 'Linnya Agent' });
  // 此前的交付回执没有执行者身份，仍按当时的持有者显示。
  p.db
    .prepare(
      `UPDATE base_task_handoffs SET receipt_json=json_remove(receipt_json,'$.agentId') WHERE row_id=? AND action='submit'`
    )
    .run(row);
  expect(await handler()).toMatchObject({ kind: 'delivered', agentLabel: '编辑' });
  // 外部执行者没有自报名称时标明是外部 Agent，不借用宿主 Agent 的名字。
  expect(p.ui({ action: 'return', table: p.table, rowId: row, revision: p.records.read(row)?.revision, key: 'again', note: '再核对一次' })).toMatchObject({ ok: true });
  expect(await run('claim', 'unnamed')).toMatchObject({ ok: true });
  expect(await handler()).toMatchObject({ kind: 'claimed', agentLabel: null, external: true });
  expect(
    await p.cli(['task', 'claim', p.table, row, String(p.records.read(row)?.revision), 'late-2'], 'other')
  ).toMatchObject({ code: 'already_claimed', message: expect.stringContaining('外部 Agent') });
  expect(await run('submit', 'unnamed', '已核对')).toMatchObject({ ok: true });
  expect(await handler()).toMatchObject({ kind: 'delivered', agentLabel: null, external: true });
});

// 前置任务指向自己就永远领不了：候选不列当前记录，各写入入口都拒绝。
it('keeps a task from becoming its own prerequisite in the picker, cells, sync files and CSV', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const { relationCandidates } = await import('../base/src/backend/features/rowWindow/relationCandidates');
  const { previewCsv } = await import('../base/src/backend/features/csv/importView');
  const { upsertRows } = await import('../base/src/backend/features/recordWrites/upsert');
  const { roles: r, table, records } = p;
  const first = p.seed({ [r.status]: p.todo, [r.instructions]: '第一章' }),
    second = p.seed({ [r.status]: p.todo, [r.instructions]: '第二章' });
  const candidates = (rowId?: string) =>
    relationCandidates(p.db, p.projectId, records, { containerId: table, columnId: r.prerequisites, query: '', rowId })
      .map(item => item.id)
      .sort();
  expect(candidates()).toEqual([first, second].sort());
  expect(candidates(first)).toEqual([second]);
  const link = (...ids: string[]) => ({ kind: 'relation' as const, targets: ids.map(id => ({ kind: 'record' as const, id })) });
  const runtime = p.rowsFor(p.db, p.projectId);
  const version = () => records.read(first)?.revision ?? 0;
  const refused = { ok: false, code: 'self_prerequisite' };
  expect(
    await p.cli(['write', 'set', table, first, String(version()), r.prerequisites, JSON.stringify(link(second, first))])
  ).toMatchObject({ ...refused, failure: { fieldId: r.prerequisites } });
  expect(
    pasteCells(p.db, runtime, table, [
      { rowId: first, columnId: r.prerequisites, expectedVersion: version(), value: link(first) },
      { rowId: second, columnId: r.prerequisites, expectedVersion: records.read(second)?.revision ?? 0, value: link(first) },
    ])
  ).toMatchObject(refused);
  expect(records.read(second)?.values[r.prerequisites]).toBeUndefined();
  // 按编号同步和 CSV 匹配更新走另一条预检，要给出同样的原因和行列位置。
  const label = (id: string) => p.layout().columns.find(c => c.columnId === id)?.label ?? '';
  const [title, before] = [label(r.instructions), label(r.prerequisites)];
  expect(
    upsertRows(runtime, table, title, [{ [title]: '第一章', [before]: link(first) }], 'editor')
  ).toMatchObject({ ...refused, committed: 0, fieldId: r.prerequisites });
  expect(
    previewCsv(p.db, p.projectId, runtime, table, `${title},${before}\n第一章,第一章\n第二章,第一章`, { match: r.instructions })
  ).toMatchObject({ issues: [{ row: 2, column: before, code: 'self_prerequisite' }] });
  expect(
    await p.cli(['write', 'set', table, first, String(version()), r.prerequisites, JSON.stringify(link(second))])
  ).toMatchObject({ ok: true });
});
