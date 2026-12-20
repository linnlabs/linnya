import assert from 'node:assert/strict';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { startWorkbenchHttp } from 'src/app-hosts/linnya/application/workbench/__tests__/workbenchHttp';
import { createConversationActivityPorts } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import { createWorkbenchPorts } from 'src/app-hosts/linnya/adapters/workbench';
import { WorkbenchSummarySchema } from '@app/schemas/workbench';
import { expect, it, vi } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { subscribeToAnyRecordChange } from 'src/domains/semantic-layer';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { readManagementWindow } from '../base/src/backend/features/projectManagement/taskWindow';
import { projectWorkItems } from '../base/src/backend/features/projectManagement/workItems';
import { taskTable } from './fixtures/baseTaskTable';

const period = { today: '2026-12-30', completedSince: 0 };
const me = { kind: 'actor', actor: { kind: 'user', id: 'local' } } as const;

// 宿主的跨项目汇总与项目管理页用同一条“等用户处理”规则，只多给出原因、说明和等待起点。
it('summarises the tasks waiting for the user exactly as the management page lists them', async ({ onTestFinished }) => {
  const p = await taskTable();
  onTestFinished(p.close);
  const { status, instructions, assignee } = p.roles;
  const submitted = p.seed({ [status]: p.todo, [instructions]: '第一章' });
  const unclaimed = p.seed({ [status]: p.doing, [instructions]: '第二章' });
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
    [unclaimed]: ['unclaimed', null],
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
    ...createWorkbenchPorts(db, {
      respond: async () => { throw new Error('场景不应恢复运行'); },
      activity: createConversationActivityPorts(db, { readControlPending: () => [] }),
      readMessageTail: async () => { throw new Error('没有待答对话'); }, listSchedules: () => [],
      decisions: { listAwaitingUser: async () => [] }, delegations: { findByConversation: () => null },
      reportFailure: (_source, error) => { throw error; },
    }),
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
  // 面板还开着时表被移进回收站：按“已变动”处理，界面会重读汇总，不能报成找不到来源。
  const orphan = p.seed({ [roles.status]: p.review });
  p.context.workspaceService.deleteNode(table);
  expect((await review({ ...approval, record_id: orphan, revision: 1, request_id: 'trashed' })).status).toBe(409);
  enabled = false;
  const disabled = await review(approval);
  expect(disabled.status).toBe(404);
  expect(await disabled.json()).toEqual({ code: 'workbench.task_not_found' });
});
