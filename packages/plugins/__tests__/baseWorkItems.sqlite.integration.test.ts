import { expect, it, vi } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { subscribeToAnyRecordChange } from 'src/domains/semantic-layer';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { readManagementWindow } from '../base/src/backend/features/projectManagement/taskWindow';
import { projectWorkItems } from '../base/src/backend/features/projectManagement/workItems';
import { taskTable } from './fixtures/baseTaskTable';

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
  const result = await projectWorkItems(() => p.db, openBaseRecords).read([p.projectId, empty]);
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
  const read = () => projectWorkItems(() => p.db, openBaseRecords).read([p.projectId]);
  expect(await read()).toMatchObject([{ state: 'ready', sourceCount: 1, counts: { todo: 0 }, needs: [] }]);
  // 项目里还有一张没有状态列的普通表；任务表进回收站后，不能把普通表当成空任务表。
  p.context.workspaceService.deleteNode(p.table);
  expect(await read()).toEqual([{ projectId: p.projectId, state: 'no_source' }]);
  expect(() => projectWorkItems(() => { throw new Error('缺少工作区服务。'); }, openBaseRecords).read([p.projectId])).toThrow();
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
