import { expect, it, vi } from 'vitest';
import {
  answer, barrier, blockedRead, Denied, installDelegationScenario, lead, levels, open, read, receipt, scenario,
} from '../__test-helpers__/delegationScenario';
import { SubagentTool } from 'src/tools/agent_control/subrun/subagent/subagentTool';

installDelegationScenario();

it.each(['start', 'continue'])('同号重放 %s 只重试启动失败的派单，成功后重放不再起轮', async kind => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('First'), answer('Follow-up')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const initial = kind === 'continue' ? await f.startTask('initial') : null;
  if (initial) await f.waitFor(initial.conversation_id, initial.dispatch.run_id);
  const replay = async () => initial
    ? receipt.parse(JSON.parse((await f.command(lead, 'continue', initial.id, '--request-id', 'retry', '--prompt', 'Finish')).stdout))
    : f.startTask('retry');
  scenario.modelAvailable = false;
  const failed = await replay();
  expect(failed.dispatch).toMatchObject({ request_id: 'retry', state: 'failed', run_id: null });
  scenario.modelAvailable = true;
  const retried = await replay();
  expect(retried).toMatchObject({ id: failed.id, conversation_id: failed.conversation_id,
    dispatch: { request_id: 'retry', state: 'started', failure: null } });
  await f.waitFor(retried.conversation_id, retried.dispatch.run_id);
  expect(await replay()).toEqual(retried);
  expect(f.host.reader.listByLead(lead)).toHaveLength(1);
  expect(f.count(retried.conversation_id)).toBe(initial ? 2 : 1);
  expect(f.notices(retried.conversation_id).filter(item => item.content.includes('request retry'))).toHaveLength(1);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('失败派单重放遇到满额时保留失败回执，释放名额后原编号可再试', async () => {
  const [hold, work] = [barrier(), barrier()];
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait },
    ...['a', 'b', 'c'].map(name => ({ ...answer(name), assertCall: work.wait })), answer('Retried')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  scenario.modelAvailable = false;
  const failed = await f.startTask('later');
  scenario.modelAvailable = true;
  const workers = await Promise.all(['a', 'b', 'c'].map(name => f.startTask(name)));
  await expect(f.startTask('later')).rejects.toThrow('project_limit');
  expect(f.host.reader.findByConversation(failed.conversation_id)?.dispatches).toEqual([failed.dispatch]);
  expect(f.count(failed.conversation_id)).toBe(0);
  work.release();
  await Promise.all(workers.map(item => f.waitFor(item.conversation_id, item.dispatch.run_id)));
  const retried = await f.startTask('later');
  await f.waitFor(failed.conversation_id, retried.dispatch.run_id);
  expect(f.count(failed.conversation_id)).toBe(1);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('续派尚在等待工具结算时，不带请求号的停止和查询都指向当前被派运行', async () => {
  const hold = barrier();
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, answer('Follow-up')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('first');
  await tool.entered();
  const follow = () => f.command(lead, 'continue', task.id, '--request-id', 'extra', '--prompt', 'Add a chart');
  const pending = await follow();
  expect(receipt.parse(JSON.parse(pending.stdout)).dispatch).toMatchObject({ state: 'accepted', run_id: null });
  expect(await follow()).toEqual(pending);
  expect((await f.command(lead, 'stop', task.id, '--request-id', 'extra')).exitCode).not.toBe(0);
  const running = { run_id: task.dispatch.run_id, status: 'running' };
  expect(JSON.parse((await f.command(lead, 'list')).stdout)).toMatchObject([{ current_run: running }]);
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({
    started_by_delegation: true, run: running, dispatch: { request_id: 'extra', run_id: null },
  });
  const stop = await f.command(lead, 'stop', task.id);
  expect(stop.exitCode, stop.stderr).toBe(0);
  expect(JSON.parse(stop.stdout)).toMatchObject({ outcome: 'cancelled', run_id: task.dispatch.run_id });
  await f.host.refresh();
  // 停止按运行生效，尚未被工具边界接走的独立续派仍按送达规则处理。
  await f.waitFor(task.conversation_id, task.dispatch.run_id, 'cancelled');
  expect(JSON.parse((await f.command(lead, 'show', task.id, '--request-id', 'first')).stdout))
    .toMatchObject({ run: { run_id: task.dispatch.run_id, status: 'cancelled' } });
  await f.host.stop();
  hold.release();
  await Promise.all([lead, task.conversation_id].map(f.idle));
});

it('同步子 Agent 的命令被拒后，派活查询显示拒绝并阻止主控续派', async () => {
  const hold = barrier();
  const f = await open([
    { ...answer('Lead'), assertCall: hold.wait },
    { toolCalls: [{ name: 'subagent', arguments: { description: 'Inspect', prompt: 'Check the data' } }] },
    { toolCalls: [{ name: 'shell', arguments: {} }] }, answer('Denied'), answer('Could not proceed'),
  ], true, [new SubagentTool(), new Denied()]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('inspect');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  expect(f.db.prepare(`SELECT json_extract(e.payload, '$.data.code') AS code FROM runs r JOIN events e ON e.run_id=r.id
    WHERE r.parent_run_id=? AND e.type='tool_output'`).all(task.dispatch.run_id)).toEqual([{ code: 'approval_denied' }]);
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({ run: { permission_denied: true } });
  const retry = await f.command(lead, 'continue', task.id, '--request-id', 'more', '--prompt', 'Try again');
  expect(retry.stderr).toContain('Permission was denied');
  expect(f.count(task.conversation_id)).toBe(2);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('只读主控能列出和查看已派工作，不能停止或续派', async () => {
  const [first, second] = [barrier(), barrier()];
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: first.wait }, read,
    { ...answer('Inspect'), assertCall: second.wait }, answer('Finished')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('task');
  await tool.entered();
  first.release();
  await f.idle(lead);
  levels.set(lead, 'read_only');
  await f.send(lead, 'Check progress');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  const list = await f.command(lead, 'list');
  const show = await f.command(lead, 'show', task.id);
  expect([list.exitCode, show.exitCode]).toEqual([0, 0]);
  expect(JSON.parse(list.stdout)).toMatchObject([{ id: task.id }]);
  expect(JSON.parse(show.stdout)).toMatchObject({ run: { run_id: task.dispatch.run_id } });
  expect((await f.command(lead, 'stop', task.id)).exitCode).not.toBe(0);
  expect((await f.command(lead, 'continue', task.id, '--request-id', 'more', '--prompt', 'More')).exitCode).not.toBe(0);
  await f.host.stop();
  tool.finish();
  second.release();
  await Promise.all([lead, task.conversation_id].map(f.idle));
});
