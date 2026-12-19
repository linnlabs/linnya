import { expect, it, vi } from 'vitest';
import {
  answer, ask, barrier, blockedRead, close, installDelegationScenario, lead, open, read, receipt, scenario,
} from '../__test-helpers__/delegationScenario';

installDelegationScenario();

type Scenario = Awaited<ReturnType<typeof open>>;
/** 服务端拒绝且不可自动重试：一次请求就收口，走的是生产里模型出错的同一条路。 */
const modelError = { failure: { kind: 'provider' as const, code: 'llm.provider_auth', retryable: false } };
const follow = (f: Scenario, id: string, request: string) =>
  f.command(lead, 'continue', id, '--request-id', request, '--prompt', `Handle ${request}`);
const show = async (f: Scenario, id: string) => JSON.parse((await f.command(lead, 'show', id)).stdout).run;
const statuses = (f: Scenario, id: string) => f.db.prepare<[string], { status: string }>(
  'SELECT status FROM runs WHERE conversation_id=? ORDER BY rowid').all(id).map(row => row.status);
const leadNotices = (f: Scenario) => f.db.prepare<[], { content: string; state: string }>(
  `SELECT content,state FROM conversation_deliveries WHERE source='delegation_result' ORDER BY ordinal`).all();
const interrupted = (f: Scenario, id: string, count = 1) => vi.waitFor(() => {
  const runs = f.db.prepare<[string], { paused_ts: number | null }>(
    'SELECT paused_ts FROM runs WHERE conversation_id=? ORDER BY rowid').all(id);
  expect(runs).toHaveLength(count);
  expect(runs[count - 1].paused_ts).not.toBeNull();
});

it('模型报错让派出的活停下，主控被叫醒后补救一次，再次同因就拦住，用户发话后重新计', async () => {
  const [first, second, third] = [barrier(), barrier(), barrier()];
  const f = await open([{ ...answer('Lead'), assertCall: first.wait }, modelError,
    { ...answer('Retry once'), assertCall: second.wait }, modelError,
    { ...answer('Give up'), assertCall: third.wait }, modelError, answer('Fixed')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('report');
  const worker = task.conversation_id;
  await interrupted(f, worker);
  expect(await show(f, task.id)).toMatchObject({ status: 'interrupted', failure: 'execution_interrupted', waiting_for: 'lead_continue' });
  expect(JSON.parse((await f.command(lead, 'list')).stdout)).toMatchObject([
    { id: task.id, current_run: { status: 'interrupted', failure: 'execution_interrupted', waiting_for: 'lead_continue' } },
  ]);
  first.release();

  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  expect(f.notices(lead)).toHaveLength(1);
  expect(f.notices(lead)[0].content).toContain('interrupted (execution_interrupted)');
  // 这份续派没有进到模型。另一份补救再次中断后，重放它也不能越过同因上限。
  scenario.modelAvailable = false;
  const failed = receipt.parse(JSON.parse((await follow(f, task.id, 'no-model')).stdout));
  expect(failed.dispatch.state).toBe('failed');
  scenario.modelAvailable = true;
  const retry = receipt.parse(JSON.parse((await follow(f, task.id, 'retry')).stdout));
  expect(retry.dispatch.state).toBe('started');
  await interrupted(f, worker, 2);
  // 原断点由新一轮取代，旧运行留在历史里，不会和新运行同时可恢复。
  expect(statuses(f, worker)).toEqual(['cancelled', 'paused']);
  second.release();

  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(5));
  expect(f.notices(lead)).toHaveLength(2);
  expect(await show(f, task.id)).toMatchObject({ status: 'interrupted', waiting_for: 'user_continue' });
  expect((await follow(f, task.id, 'again')).stderr).toContain('execution_interrupted');
  expect((await follow(f, task.id, 'no-model')).stderr).toContain('Repeated failure');
  // 先停掉再派也算同一件事的重试，不能绕过上限。
  expect((await f.command(lead, 'stop', task.id)).exitCode).toBe(0);
  expect((await follow(f, task.id, 'after-stop')).stderr).toContain('Repeated failure');
  expect(f.count(worker)).toBe(2);

  await f.send(worker, 'Try it once more');
  await interrupted(f, worker, 3);
  const last = receipt.parse(JSON.parse((await follow(f, task.id, 'user-asked')).stdout));
  await f.waitFor(worker, last.dispatch.run_id);
  await f.host.stop();
  third.release();
  await f.idle(lead);
});

it('应用重启打断派出的活，主控收到一次中断提醒，用户继续后再收到完成', async () => {
  const hold = barrier();
  const original = await open([{ ...answer('Lead'), assertCall: hold.wait },
    { ...answer('Never finishes'), assertCall: () => new Promise<void>(() => {}) }]);
  const root = await original.send(lead);
  await vi.waitFor(() => expect(original.ai.getCalls()).toHaveLength(1));
  const task = await original.startTask('restart');
  const worker = task.conversation_id;
  await vi.waitFor(() => expect(original.ai.getCalls()).toHaveLength(2));
  hold.release();
  await original.waitFor(lead, root.runId);
  await close();

  const f = await open([answer('Told the user'), answer('Finished'), answer('Reviewed')]);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(1));
  expect(f.notices(lead)[0].content).toContain('interrupted');
  await f.idle(lead);
  await f.host.refresh();
  expect(f.count(lead)).toBe(2);
  const run = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!run?.pause || !run.execution_id) throw new Error('Expected the interrupted run');
  await f.flow.continueRunDetached(run.run_id, { conversation_id: worker, expected_execution_id: run.execution_id,
    expected_updated_at: run.pause.updated_at });
  await f.waitFor(worker, task.dispatch.run_id);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(2));
  expect(f.notices(lead)[1].content).toContain('completed');
  await f.idle(lead);
});

it('主控还没看到中断提醒时用户已经继续，再次中断只提醒最近这一次', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, modelError, modelError]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('twice');
  await interrupted(f, task.conversation_id);
  await vi.waitFor(() => expect(leadNotices(f)).toHaveLength(1));
  const run = (await f.flow.getActiveForegroundRun(task.conversation_id)).run;
  if (!run?.pause || !run.execution_id) throw new Error('Expected the interrupted run');
  await f.flow.continueRunDetached(run.run_id, { conversation_id: task.conversation_id, expected_execution_id: run.execution_id,
    expected_updated_at: run.pause.updated_at });
  await vi.waitFor(() => expect(leadNotices(f).map(item => item.state)).toEqual(['cancelled', 'pending']));
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('用户暂停后主控不能停止或续派，排队的答复等用户继续后随原运行送达一次', async () => {
  const hold = barrier();
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, answer('Finished')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('paused');
  const worker = task.conversation_id;
  await tool.entered();
  const active = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!active?.execution_id) throw new Error('Expected the delegated run');
  const paused = await f.flow.pauseRun(active.run_id, worker, active.execution_id);
  if (!paused.run?.pause?.settled) throw new Error('Expected settled pause');
  await f.host.refresh();
  expect(leadNotices(f)).toEqual([]);
  expect(await show(f, task.id)).toMatchObject({ status: 'paused', waiting_for: 'user_continue' });
  const rejected = await follow(f, task.id, 'override');
  expect(rejected.exitCode).not.toBe(0);
  expect(rejected.stderr).toContain('paused');
  f.decide('choice', worker);
  const stop = await f.command(lead, 'stop', task.id);
  expect(stop.exitCode).not.toBe(0);
  expect(stop.stderr).toBe(rejected.stderr);
  await f.host.refresh();
  expect(f.host.delivery.read(['choice']).get('choice')).toEqual({ state: 'pending' });
  expect(statuses(f, worker)).toEqual(['paused']);
  tool.finish();
  await f.flow.continueRunDetached(active.run_id, { conversation_id: worker, expected_execution_id: active.execution_id,
    expected_updated_at: paused.run.pause.updated_at });
  await f.waitFor(worker, active.run_id);
  expect(f.host.delivery.read(['choice']).get('choice')).toEqual({ state: 'delivered', runId: active.run_id });
  expect(f.notices(worker).filter(item => item.content.includes('User selected option two'))).toHaveLength(1);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it.each(['pause', 'stop'] as const)('用户停下被派的活（%s）又在主控对话里让它接着做，主控续派由新一轮接手', async how => {
  const hold = barrier();
  const second = barrier();
  const tool = blockedRead();
  // 用户停掉会给主控一条结果提醒，多起一轮；暂停不提醒。
  const noted = how === 'stop' ? [answer('Noted')] : [];
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, ...noted,
    { ...answer('Resuming'), assertCall: second.wait }, answer('Finished'), answer('Reported')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('manual');
  const worker = task.conversation_id;
  await tool.entered();
  const active = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!active?.execution_id) throw new Error('Expected the delegated run');
  if (how === 'pause') await f.flow.pauseRun(active.run_id, worker, active.execution_id);
  else await f.flow.cancelRun(active.run_id, worker, 'user_stop');
  await vi.waitFor(() => expect(statuses(f, worker)).toEqual([how === 'pause' ? 'paused' : 'cancelled']));
  // 用户停下之后还没有说过话，主控不能自己接着派。
  expect((await follow(f, task.id, 'override')).stderr).toContain('user');
  hold.release();
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(2 + noted.length));
  await f.idle(lead);

  await f.send(lead, 'I paused that by mistake. Let it finish.');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3 + noted.length));
  if (how === 'pause') expect(await show(f, task.id)).toMatchObject({ status: 'paused', waiting_for: 'lead_continue' });
  const resumed = receipt.parse(JSON.parse((await follow(f, task.id, 'resume')).stdout));
  expect(resumed.dispatch.state).toBe('started');
  await f.waitFor(worker, resumed.dispatch.run_id);
  expect(statuses(f, worker)).toEqual(['cancelled', 'completed']);
  second.release();
  await f.idle(lead);
});

it('用户暂停后答了主控的提问，也算在主控对话里表了态', async () => {
  const hold = barrier();
  const second = barrier();
  const tool = blockedRead();
  const f = await open([{ ...ask, assertCall: hold.wait }, read,
    { ...answer('Resuming'), assertCall: second.wait }, answer('Finished'), answer('Reported')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('manual');
  const worker = task.conversation_id;
  await tool.entered();
  const active = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!active?.execution_id) throw new Error('Expected the delegated run');
  await f.flow.pauseRun(active.run_id, worker, active.execution_id);
  await vi.waitFor(() => expect(statuses(f, worker)).toEqual(['paused']));
  hold.release();
  await vi.waitFor(() => expect(statuses(f, lead)).toEqual(['awaiting_user']));
  await f.respond(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  const resumed = receipt.parse(JSON.parse((await follow(f, task.id, 'resume')).stdout));
  await f.waitFor(worker, resumed.dispatch.run_id);
  second.release();
  await f.idle(lead);
});

it('用户暂停前就排着队的续派，不会因为他后来在主控对话里说别的事而自己恢复', async () => {
  const hold = barrier();
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, answer('Other work')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('queued');
  const worker = task.conversation_id;
  await tool.entered();
  expect(receipt.parse(JSON.parse((await follow(f, task.id, 'add')).stdout)).dispatch.state).toBe('accepted');
  const active = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!active?.execution_id) throw new Error('Expected the delegated run');
  await f.flow.pauseRun(active.run_id, worker, active.execution_id);
  await vi.waitFor(() => expect(statuses(f, worker)).toEqual(['paused']));
  hold.release();
  await f.idle(lead);
  const other = await f.send(lead, 'Work on something else');
  await f.waitFor(lead, other.runId);
  await f.host.refresh();
  f.host.delivery.poke(worker);
  await f.idle(lead);
  expect(statuses(f, worker)).toEqual(['paused']);
});

it('后台答复正准备取代中断时用户先停止，答复留到用户下次发话只送一次', async () => {
  const f = await open([modelError, answer('Received')]);
  const root = await f.send(lead);
  await interrupted(f, lead);
  f.decide('choice', lead);
  expect(await f.flow.cancelRun(root.runId, lead, 'user_stop')).toMatchObject({ outcome: 'cancelled' });
  await f.host.refresh();
  await f.idle(lead);
  expect(statuses(f, lead)).toEqual(['cancelled']);
  expect(f.host.delivery.read(['choice']).get('choice')).toEqual({ state: 'pending' });
  const user = await f.send(lead, 'Continue now');
  await f.waitFor(lead, user.runId);
  expect(f.host.delivery.read(['choice']).get('choice')).toEqual({ state: 'delivered', runId: user.runId });
  expect(f.notices(lead)).toHaveLength(1);
});

it.each(['execution_interrupted', 'tool_reconciliation_required'])('用户在 %s 的对话里答复决策卡，只有命令结果不明时等用户继续', async reason => {
  const original = await open([modelError], false);
  await original.send(lead);
  await interrupted(original, lead);
  // 对账结果由恢复流程写入；这里只关心已经落库的原因怎样影响自动起轮。
  original.db.prepare('UPDATE runs SET pause_reason=? WHERE conversation_id=?').run(reason, lead);
  await close();
  const f = await open([answer('Took option two')]);
  f.decide('choice', lead);
  await f.host.refresh();
  if (reason === 'execution_interrupted') {
    await vi.waitFor(() => expect(f.host.delivery.read(['choice']).get('choice')?.state).toBe('delivered'));
    await f.idle(lead);
    expect(statuses(f, lead)).toEqual(['cancelled', 'completed']);
    return;
  }
  expect(f.host.delivery.read(['choice']).get('choice')).toEqual({ state: 'pending' });
  expect(statuses(f, lead)).toEqual(['paused']);
});

it('命令结果不明时主控不能停止或续派，断点留给用户核对', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, modelError], false);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('unknown-effect');
  await interrupted(f, task.conversation_id);
  f.db.prepare(`UPDATE runs SET pause_reason='tool_reconciliation_required' WHERE conversation_id=?`).run(task.conversation_id);
  f.host.start();
  await f.host.refresh();
  expect(leadNotices(f)).toHaveLength(1);
  expect(await show(f, task.id)).toMatchObject({ status: 'interrupted', waiting_for: 'user_continue' });
  const rejected = await follow(f, task.id, 'rerun');
  expect(rejected.exitCode).not.toBe(0);
  expect(rejected.stderr).toContain('tool_reconciliation_required');
  const stop = await f.command(lead, 'stop', task.id, '--request-id', 'unknown-effect');
  expect(stop.exitCode).not.toBe(0);
  expect(stop.stderr).toBe(rejected.stderr);
  await f.host.refresh();
  expect(statuses(f, task.conversation_id)).toEqual(['paused']);
  expect((await f.flow.getActiveForegroundRun(task.conversation_id)).run).toMatchObject({
    run_id: task.dispatch.run_id, pause: { settled: true, reason: 'tool_reconciliation_required' },
  });
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});
