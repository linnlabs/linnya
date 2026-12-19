import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import { CommandApprovalPendingProjectionV1Schema } from '@app/schemas/commands';
import { createServer } from 'node:http';
import express from 'express';
import { createConversationActivityRouter } from 'src/features/conversation/activity/conversationActivityRouter';
import { createConversationActivityPorts } from '../../persistence/run-registry';
import { subscribeRunActivity } from '../../persistence/run-activity-signal';
import { BaseTool } from 'src/tools/types';
import { createLocalConversationDirectoryPort } from 'src/infra/adapters/conversation-files/local-directory';
import { createConversationCleanupUseCase, createConversationLifecycleGate } from '../../../application/conversation-lifecycle';
import { createProjectDeletionUseCase } from '../../../application/project-deletion';
import { createSqliteProjectDeletionCatalog } from '../../persistence/project-deletion';
import { SqliteConversationDirectoryCleanupJobPort } from '../../persistence/conversation-files';
import { SqliteConversationCommandApprovalPort } from '../../persistence/command-approvals';
import { createEventStoreConversationFactsDeletionPort, createEventStoreConversationFactsPort } from '../../persistence/conversation-facts';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProjectLifecycle } from 'src/domains/projects';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import {
  answer, ask, barrier, blockedRead, close, installDelegationScenario, lead, levels, open, read, receipt, scenario,
} from '../__test-helpers__/delegationScenario';

installDelegationScenario();

it('主控继续本轮，两件工作独立结束，只合并唤醒一次，按请求读最终答复', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead finished'), assertCall: hold.wait }, answer('First report'), answer('Second report'), answer('Reviewed')]);
  const root = await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const first = await f.startTask('first');
  expect(await f.startTask('first')).toEqual(first);
  await expect(f.startTask('first', 'changed')).rejects.toThrow(/different input/u);
  const second = await f.startTask('second');
  await f.waitFor(first.conversation_id, first.dispatch.run_id);
  await f.waitFor(second.conversation_id, second.dispatch.run_id);
  await f.host.refresh();
  expect(f.host.links().links).toHaveLength(2);
  expect(f.count(first.conversation_id)).toBe(1);
  expect(f.count(lead)).toBe(1);
  expect(f.notices(lead)).toEqual([]);
  const result = await f.command(lead, 'show', first.id, '--request-id', 'first');
  expect(JSON.parse(result.stdout)).toMatchObject({ run: { status: 'completed', final_answer: 'First report', last_activity_at: expect.any(Number) } });
  hold.release();
  await f.waitFor(lead, root.runId);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(2));
  await f.idle(lead);
  await f.host.refresh();
  expect(f.count(lead)).toBe(2);
  expect(JSON.stringify(f.ai.getCalls()[3].messages)).toContain(first.id);
  expect(JSON.stringify(f.ai.getCalls()[3].messages)).toContain(second.id);
});

it('四份并发派单只接纳三份，满额不建对话，被派的根不能递归派单', async () => {
  const hold = barrier();
  const f = await open(() => ({ ...answer('Done'), assertCall: hold.wait }));
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const results = await Promise.allSettled(['a','b','c','d'].map(name => f.startTask(name)));
  const links = f.host.reader.listByLead(lead);
  expect(links).toHaveLength(3);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(3);
  const failure = results.find(r => r.status === 'rejected');
  for (const item of links) expect(String(failure?.reason)).toContain(item.id);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(4));
  const denied = await f.command(links[0].conversation_id, 'start', '--agent', 'default', '--title', 'nested', '--request-id', 'nested', '--prompt', 'nested');
  expect(denied.exitCode).not.toBe(0);
  await f.host.stop();
  hold.release();
  await Promise.all([lead, ...links.map(item => item.conversation_id)].map(f.idle));
});

it('用户在被派对话中发言后，主控仍读原答复，不能停用户运行，续派按冻结上限接纳', async () => {
  const first = barrier();
  const user = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: first.wait }, answer('Original'),
    { ...answer('Personal'), assertCall: user.wait }, answer('Continued')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('handoff');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  const personal = await f.send(task.conversation_id, 'User priority');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  expect((await f.command(lead, 'stop', task.id)).exitCode).not.toBe(0);
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({
    current_run_id: personal.runId, run: { final_answer: 'Original' },
  });
  user.release();
  await f.waitFor(task.conversation_id, personal.runId);
  levels.set(task.conversation_id, 'full_access');
  const result = await f.command(lead, 'continue', task.id, '--request-id', 'follow-up', '--prompt', 'Check user priority');
  const next = receipt.parse(JSON.parse(result.stdout));
  await f.waitFor(task.conversation_id, next.dispatch.run_id);
  expect(f.db.prepare('SELECT permission_level FROM conversation_run_command_permissions WHERE run_id=?').get(next.dispatch.run_id))
    .toEqual({ permission_level: 'standard' });
  expect(JSON.stringify(f.ai.getCalls()[3].messages)).toContain('User priority');
  await f.host.refresh();
  expect(f.db.prepare(`SELECT count(*) AS n FROM conversation_deliveries WHERE source='delegation_result'`).get()).toEqual({ n: 2 });
  await f.host.stop();
  first.release();
  await f.idle(lead);
});

it.each(['scheduled','read_only'] as const)('%s 的真实根运行不能派单', async kind => {
  const hold = barrier();
  if (kind === 'read_only') levels.set(lead, kind);
  const f = await open([{ ...answer('end'), assertCall: hold.wait }]);
  await f.send(lead, 'test', kind === 'scheduled');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  await expect(f.startTask('denied')).rejects.toThrow(/lead run|write access/u);
  expect(f.host.reader.listByLead(lead)).toHaveLength(0);
  hold.release();
  await f.idle(lead);
});

it('用户停掉主控并重启后不自动叫醒，下次主动发话同轮送达', async () => {
  const hold = barrier();
  const original = await open([{ ...answer('Interrupted'), assertCall: hold.wait }, answer('Report')]);
  const root = await original.send(lead);
  await vi.waitFor(() => expect(original.ai.getCalls()).toHaveLength(1));
  const task = await original.startTask('stopped');
  await original.waitFor(task.conversation_id, task.dispatch.run_id);
  const cancel = original.flow.cancelRun(root.runId, lead, 'user_cancel');
  await vi.waitFor(() => expect(original.db.prepare('SELECT status FROM runs WHERE id=?').get(root.runId)).toEqual({ status: 'cancelled' }));
  hold.release();
  await cancel;
  await original.host.refresh();
  expect(original.notices(lead)).toHaveLength(0);
  await close();
  const f = await open([answer('Back')]);
  await f.host.refresh();
  expect(f.count(lead)).toBe(1);
  const resumed = await f.send(lead, 'Review now');
  await f.waitFor(lead, resumed.runId);
  expect(f.notices(lead)).toHaveLength(1);
  expect(JSON.stringify(f.ai.getCalls()[0].messages)).toContain(task.id);
  expect(f.count(lead)).toBe(2);
});

it('结果已落库、尚未登记唤醒时重启，补送后再重启不重复', async () => {
  const hold = barrier();
  const first = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Done')], false);
  await first.send(lead);
  await vi.waitFor(() => expect(first.ai.getCalls()).toHaveLength(1));
  const task = await first.startTask('recover');
  await first.waitFor(task.conversation_id, task.dispatch.run_id);
  hold.release();
  await first.idle(lead);
  expect(first.notices(lead)).toHaveLength(0);
  await close();
  const second = await open([answer('Woken')]);
  await vi.waitFor(() => expect(second.notices(lead)).toHaveLength(1));
  await second.idle(lead);
  await close();
  const third = await open([]);
  await third.host.refresh();
  expect(third.count(lead)).toBe(2);
  expect(third.notices(lead)).toHaveLength(1);
});

it('主控等待提问时不送，恢复并完成后再起一轮', async () => {
  const hold = barrier();
  const f = await open([{ ...ask, assertCall: hold.wait }, answer('Report'), answer('Resumed'), answer('Review')]);
  const root = await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('blocked');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  hold.release();
  await f.waitFor(lead, root.runId, 'awaiting_user');
  await f.host.refresh();
  expect(f.notices(lead)).toHaveLength(0);
  await f.respond(lead);
  await f.waitFor(lead, root.runId);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(1));
  await f.idle(lead);
  expect(f.count(lead)).toBe(2);
});

it('无可用模型不空转，条件恢复后按原回执补送，正文文件不能越过目录', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Report')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const start = (file: string) => f.command(lead, 'start', '--title', 'Report', '--agent', 'default', '--request-id', 'file', '--prompt-file', file);
  symlinkSync(join(process.cwd(), 'README.md'), join(scenario.directory, 'outside.md'));
  expect((await start('outside.md')).exitCode).not.toBe(0);
  writeFileSync(join(scenario.directory, 'job.txt'), 'Read the report');
  scenario.modelAvailable = false;
  const task = receipt.parse(JSON.parse((await start('conversation:/job.txt')).stdout));
  expect(task.dispatch).toMatchObject({ state: 'failed', failure: expect.stringContaining('model') });
  await f.host.refresh();
  expect(f.count(task.conversation_id)).toBe(0);
  scenario.modelAvailable = true;
  f.host.delivery.poke(task.conversation_id);
  await vi.waitFor(() => expect(f.notices(task.conversation_id)).toHaveLength(1));
  await f.idle(task.conversation_id);
  expect(JSON.stringify(f.ai.getCalls()[1].messages)).toContain('Read the report');
  expect(f.host.reader.findByConversation(task.conversation_id)?.dispatches[0].state).toBe('started');
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('可恢复暂停不会被结果替换，继续原运行收口后才唤醒', async () => {
  const tool = blockedRead();
  const f = await open([read, answer('Worker'), answer('Resumed'), answer('Lead review')], true, [tool.tool]);
  const root = await f.send(lead);
  await tool.entered();
  const task = await f.startTask('pause');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  const paused = await f.flow.pauseRun(root.runId, lead, root.executionId);
  await f.host.refresh();
  expect(f.count(lead)).toBe(1);
  expect(f.notices(lead)).toHaveLength(0);
  if (!paused.run?.pause?.settled) throw new Error('Expected settled pause');
  tool.finish();
  await f.flow.continueRunDetached(root.runId, { conversation_id: lead, expected_execution_id: root.executionId,
    expected_updated_at: paused.run.pause.updated_at });
  await f.waitFor(lead, root.runId);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(1));
  await f.idle(lead);
});

it('进行中的续派与决策答复在同一批工具之后送达，when_idle 不插话', async () => {
  const tool = blockedRead();
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, answer('Combined'), answer('Later')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('mid');
  await tool.entered();
  const next = await f.command(lead, 'continue', task.id, '--request-id', 'more', '--prompt', 'Amend the report');
  expect(receipt.parse(JSON.parse(next.stdout)).dispatch.state).toBe('accepted');
  const conversationId = task.conversation_id;
  createWorkspaceWriteTransaction(f.db, () => {
    f.host.delivery.enqueueInTransaction({ id: 'answer', conversationId, source: 'decision_answer', timing: 'next_step',
      content: 'User selected a file', summary: { key: 'decision.selection', params: {} } });
    f.host.delivery.enqueueInTransaction({ id: 'later', conversationId, source: 'decision_answer', timing: 'when_idle',
      content: 'Review after finishing', summary: { key: 'decision.selection', params: {} } });
  })();
  f.host.delivery.poke(conversationId);
  expect(f.notices(conversationId)).toHaveLength(1);
  tool.finish();
  await f.waitFor(conversationId, task.dispatch.run_id);
  expect(f.host.delivery.read(['answer']).get('answer')).toEqual({ state: 'delivered', runId: task.dispatch.run_id });
  const prompt = JSON.stringify(f.ai.getCalls()[2].messages);
  expect(prompt).toContain('Amend the report');
  expect(prompt).toContain('User selected a file');
  expect(prompt).not.toContain('Review after finishing');
  expect(f.host.reader.findByConversation(conversationId)?.dispatches[1].run_id).toBe(task.dispatch.run_id);
  await vi.waitFor(() => expect(f.notices(conversationId)).toHaveLength(4));
  await f.idle(conversationId);
  expect(f.count(conversationId)).toBe(2);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('同一等待只唤醒一次，原生问卷恢复后另记终态，主控无权代答', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, ask, answer('Waiting'), answer('Done'), answer('Review')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('ask');
  const id = task.conversation_id;
  await f.waitFor(id, task.dispatch.run_id, 'awaiting_user');
  await f.host.refresh();
  await f.host.refresh();
  expect((await f.command(lead, 'continue', task.id, '--request-id', 'invalid', '--prompt', 'Ignore the question')).exitCode).not.toBe(0);
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({ run: { waiting_for: 'user_answer' } });
  hold.release();
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(1));
  await f.idle(lead);
  await f.respond(id);
  await f.waitFor(id, task.dispatch.run_id);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(2));
  await f.idle(lead);
  expect(f.notices(lead)[1].content).toContain('completed');
});

/** 生产的对话清理流程；删除主控时它会先停掉正在跑的一轮，需要放行脚本模型。 */
function createCleanup(f: Awaited<ReturnType<typeof open>>, hold: ReturnType<typeof barrier>) {
  return createConversationCleanupUseCase({
    gate: createConversationLifecycleGate(), jobs: new SqliteConversationDirectoryCleanupJobPort(f.db),
    directories: createLocalConversationDirectoryPort({ storageRoot: scenario.directory }),
    artifacts: { async deleteForConversation() {} }, approvals: new SqliteConversationCommandApprovalPort(f.db),
    commandCardSettlements: { async deleteForConversationAndWait() {} },
    activity: { beginStopping() {}, forgetDeletedConversation() {}, async stopAndWait(id) {
      const stopped = f.flow.stopConversationActivityAndWait(id);
      hold.release();
      await stopped;
    } },
    facts: createEventStoreConversationFactsPort(f.eventStore), factsDeletion: createEventStoreConversationFactsDeletionPort(f.eventStore),
  });
}

it.each(['lead', 'worker', 'project'])('删除 %s 后不再为已失效的关系起轮', async scope => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Report')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('removed');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  await f.host.refresh();
  const cleanup = createCleanup(f, hold);
  if (scope === 'project') {
    await createProjectDeletionUseCase({ catalog: createSqliteProjectDeletionCatalog(f.db, createProjectLifecycle(f.db)),
      conversations: cleanup }).requestDeletion(scenario.projectId);
  } else await cleanup.requestDeletion(scope === 'lead' ? lead : task.conversation_id);
  hold.release();
  if (scope === 'worker') await f.idle(lead);
  await f.host.refresh();
  expect(f.host.links().links).toEqual([]);
  if (scope === 'lead') expect(f.host.reader.findByConversation(task.conversation_id)?.lead_conversation_id).toBeNull();
  else expect(f.host.reader.findByConversation(task.conversation_id)).toBeNull();
  // 只有单独删除被派对话时，主控才需要知道这件事没了；那条提醒不为自己起一轮。
  expect(f.db.prepare("SELECT count(*) AS n FROM conversation_deliveries WHERE state='pending'").get()).toEqual({ n: scope === 'worker' ? 1 : 0 });
  expect(f.ai.getCalls()).toHaveLength(2);
});

it.each(['running', 'finished'])('用户删除 %s 的被派对话，主控不为此单独起轮，用户下次发话时得知', async stage => {
  const hold = barrier();
  const work = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, { ...answer('Work'), assertCall: work.wait }, answer('Understood')]);
  const root = await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('gone');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(2));
  if (stage === 'finished') {
    work.release();
    await f.waitFor(task.conversation_id, task.dispatch.run_id);
    await f.host.refresh();
  }
  await createCleanup(f, work).requestDeletion(task.conversation_id);
  hold.release();
  await f.waitFor(lead, root.runId);
  await f.host.refresh();
  expect(f.count(lead)).toBe(1);
  const next = await f.send(lead, 'How is it going?');
  await f.waitFor(lead, next.runId);
  expect(f.notices(lead)).toHaveLength(1);
  expect(f.notices(lead)[0].content).toContain('deleted');
  expect(f.notices(lead)[0].content).toContain(task.id);
});

it('主控对话换成别的角色后结果先留着，不替用户启动那个角色，换回来才送达', async () => {
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Work'), answer('Reviewed')]);
  const root = await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('role');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  await f.eventStore.updateSelectedAgent(lead, ConversationSelectedAgentIdSchema.parse('research_v1'), scenario.projectId);
  hold.release();
  await f.waitFor(lead, root.runId);
  await f.host.refresh();
  expect(f.count(lead)).toBe(1);
  expect(f.db.prepare(`SELECT state FROM conversation_deliveries WHERE source='delegation_result'`).all()).toEqual([{ state: 'pending' }]);
  await f.eventStore.updateSelectedAgent(lead, ConversationSelectedAgentIdSchema.parse('default'), scenario.projectId);
  await vi.waitFor(() => expect(f.notices(lead)).toHaveLength(1));
  await f.idle(lead);
  expect(f.db.prepare('SELECT agent_spec_id AS agent FROM runs WHERE conversation_id=?').all(lead)).toEqual([{ agent: 'default' }, { agent: 'default' }]);
});

it('审批时释放名额，拒绝后同一派单不能续派，等待和完成各登记一次', async () => {
  const hold = barrier();
  const entered = barrier();
  const reject = barrier();
  class Approval extends BaseTool {
    readonly name = 'shell';
    readonly description = 'Command approval fixture';
    readonly parameters = { type: 'object' as const, properties: {}, required: [] };
    async run() {
      entered.release();
      await reject.wait();
      return JSON.stringify({ data: { status: 'rejected', code: 'approval_denied', presentationText: 'Rejected' }, observation: 'Rejected' });
    }
  }
  const f = await open([ { ...answer('Lead'), assertCall: hold.wait }, { toolCalls: [{ name: 'shell', arguments: {} }] },
    ...['a','b','c'].map(name => ({ ...answer(name), assertCall: hold.wait })), answer('Denied') ], true, [new Approval()]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('approval');
  await entered.wait();
  f.pending.push(CommandApprovalPendingProjectionV1Schema.parse({ protocol_version: 1, kind: 'command_approval_pending_projection',
    approval_request_id: 'command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21',
    conversation_id: task.conversation_id, agent_run_id: task.dispatch.run_id, origin_tool_call_id: 'shell-call',
    command_execution_id: 'command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21', command: 'rm example', cwd: scenario.directory,
    reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.file', category: 'delete' }],
    available_choices: ['allow_once','deny'], requested_at_ms: Date.now(), status: 'awaiting_reply' }));
  await f.host.refresh();
  const follow = () => f.command(lead, 'continue', task.id, '--request-id', 'retry', '--prompt', 'Try again');
  expect((await follow()).stderr).toContain('Waiting for the user');
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({ run: { waiting_for: 'user_approval' } });
  const workers = await Promise.all(['a','b','c'].map(name => f.startTask(name)));
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(5));
  f.pending.pop();
  reject.release();
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  await f.host.refresh();
  expect((await follow()).stderr).toContain('Permission was denied');
  expect(f.db.prepare(`SELECT state FROM conversation_deliveries WHERE source='delegation_result' ORDER BY ordinal`).all()).toEqual([
    { state: 'cancelled' }, { state: 'pending' },
  ]);
  await f.host.stop();
  hold.release();
  await Promise.all([lead, ...workers.map(item => item.conversation_id)].map(f.idle));
});

it('命令被拒后 Agent 换个做法请用户选，用户的答复照常让对话继续', async () => {
  class Denied extends BaseTool {
    readonly name = 'shell';
    readonly description = 'Denied command fixture';
    readonly parameters = { type: 'object' as const, properties: {}, required: [] };
    async run() {
      return JSON.stringify({ data: { status: 'rejected', code: 'approval_denied', presentationText: 'Rejected' }, observation: 'Rejected' });
    }
  }
  const f = await open([{ toolCalls: [{ name: 'shell', arguments: {} }] }, answer('Asked for another way'), answer('Took option two')], true, [new Denied()]);
  const first = await f.send(lead);
  await f.waitFor(lead, first.runId);
  f.decide('after-denial', lead);
  await vi.waitFor(() => expect(f.host.delivery.read(['after-denial']).get('after-denial')?.state).toBe('delivered'));
  await f.idle(lead);
  expect(f.count(lead)).toBe(2);
});

it('主控可以停止自己派出的运行，侧栏 HTTP 只公开关系，隐藏 Agent 不接单', async () => {
  const hold = barrier();
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, read, answer('Corrected')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const unavailable = await f.command(lead, 'start', '--agent', 'project_planning', '--title', 'Hidden', '--request-id', 'x', '--prompt', 'Work');
  expect(unavailable.exitCode).not.toBe(0);
  const changed = new Set<string>();
  const unsubscribe = subscribeRunActivity(f.db, id => changed.add(id));
  const task = await f.startTask('stop');
  await tool.entered();
  unsubscribe();
  expect(changed.has(task.conversation_id)).toBe(true);
  const app = express();
  app.use('/api/v1/conversation', createConversationActivityRouter(createConversationActivityPorts(f.db, f.approvals), f.host.links));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No HTTP address');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/conversation/delegations`);
    expect(await response.json()).toEqual({ links: [{ conversation_id: task.conversation_id, lead_conversation_id: lead }] });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  const result = await f.command(lead, 'stop', task.id, '--request-id', 'stop');
  expect(JSON.parse(result.stdout)).toMatchObject({ outcome: 'cancelled', run_id: task.dispatch.run_id });
  await f.waitFor(task.conversation_id, task.dispatch.run_id, 'cancelled');
  await f.host.refresh();
  expect(f.db.prepare(`SELECT id FROM conversation_deliveries WHERE source='delegation_result'`).all()).toEqual([]);
  const follow = await f.command(lead, 'continue', task.id, '--request-id', 'corrected', '--prompt', 'New direction');
  const next = receipt.parse(JSON.parse(follow.stdout));
  await f.waitFor(task.conversation_id, next.dispatch.run_id);
  expect(f.count(task.conversation_id)).toBe(2);
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it('接纳前用户先发话，自动起轮输掉后只随用户那一轮送达', async () => {
  const f = await open([answer('First'), answer('Together')]);
  const first = await f.send(lead);
  await f.waitFor(lead, first.runId);
  const held = barrier();
  const entered = barrier();
  const start = f.flow.nextDetached.bind(f.flow);
  vi.spyOn(f.flow, 'nextDetached').mockImplementationOnce(async (request, delivery) => {
    entered.release();
    await held.wait();
    return start(request, delivery);
  });
  createWorkspaceWriteTransaction(f.db, () => f.host.delivery.enqueueInTransaction({ id: 'together', conversationId: lead,
    source: 'decision_answer', timing: 'when_idle', content: 'User selected draft one', summary: { key: 'decision.choice', params: {} } }))();
  f.host.delivery.poke(lead);
  await entered.wait();
  const user = await f.send(lead, 'Check it');
  await f.waitFor(lead, user.runId);
  held.release();
  await f.host.refresh();
  await f.host.stop();
  expect(f.count(lead)).toBe(2);
  expect(f.host.delivery.read(['together']).get('together')).toEqual({ state: 'delivered', runId: user.runId });
  expect(f.notices(lead)).toHaveLength(1);
});

it('满额等待的答复在用户主动运行释放名额后自动送达', async () => {
  const hold = barrier();
  const user = barrier();
  const held = { ...answer('Still working'), assertCall: hold.wait };
  const f = await open([held, answer('Waiting for a decision'), answer('Idle'), held, held,
    { ...answer('User work'), assertCall: user.wait }, answer('Decision applied')]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const target = await f.startTask('decision');
  await f.waitFor(target.conversation_id, target.dispatch.run_id);
  const other = await f.startTask('user');
  await f.waitFor(other.conversation_id, other.dispatch.run_id);
  const a = await f.startTask('a');
  const b = await f.startTask('b');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(5));
  const personal = await f.send(other.conversation_id);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(6));
  await expect(f.startTask('fourth')).rejects.toThrow('project_limit');
  f.decide('waiting', target.conversation_id);
  await f.host.refresh();
  expect(f.host.delivery.read(['waiting']).get('waiting')).toEqual({ state: 'pending' });
  user.release();
  await f.waitFor(other.conversation_id, personal.runId);
  await vi.waitFor(() => expect(f.host.delivery.read(['waiting']).get('waiting')?.state).toBe('delivered'));
  await f.idle(target.conversation_id);
  await f.host.refresh();
  const wake = f.db.prepare<[], { content: string }>(`SELECT content FROM conversation_deliveries
    WHERE source='delegation_result' ORDER BY ordinal DESC LIMIT 1`).get();
  const id = wake?.content.match(/--run-id (\S+)\./u)?.[1];
  if (!id) throw new Error('Expected exact run reference');
  expect(JSON.parse((await f.command(lead, 'show', target.id, '--run-id', id)).stdout)).toMatchObject({ run: { final_answer: 'Decision applied' } });
  await f.host.stop();
  hold.release();
  await Promise.all([lead, a.conversation_id, b.conversation_id].map(f.idle));
});

it('派活、决策答复和叫醒主控都沿用用户为对话选的模型与思考档位，不换成目录默认', async () => {
  const fixture = modelCatalog.getModel('scripted-test-model');
  if (!fixture) throw new Error('Missing model fixture');
  const chosen: ModelConfig = { ...fixture, id: 'chosen-model', reasoning: { supported_efforts: ['low', 'high'], default_effort: 'low' } };
  vi.spyOn(modelCatalog, 'getModel').mockImplementation(id => [fixture, chosen].find(model => model.id === id));
  const hold = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Work'), answer('Selection'), answer('Reviewed')]);
  await f.flow.nextDetached({ conversation_id: lead, project_id: scenario.projectId,
    new_events: [{ type: 'user_input', content: 'User request', timestamp: Date.now(), source: 'user' }],
    options: { promptKey: 'default', model_id: chosen.id, reasoning_effort: 'high', project_metadata: { id: scenario.projectId } } });
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('model');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  f.decide('choice', task.conversation_id);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  await f.idle(task.conversation_id);
  hold.release();
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(4));
  await f.idle(lead);
  expect(f.ai.getCalls().map(call => [call.modelId, call.options.reasoning_effort])).toEqual(
    Array.from({ length: 4 }, () => [chosen.id, 'high']));
});

it('只含决策答复的后台轮次沿用派单上限，普通对话和用户自己发话保留全局权限', async () => {
  const hold = barrier();
  levels.set(lead, 'standard');
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, answer('Work'), answer('Selection'),
    answer('Personal'), answer('Ordinary')], true, [], 'full_access');
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('decision');
  await f.waitFor(task.conversation_id, task.dispatch.run_id);
  const permission = (id: string) => f.db.prepare('SELECT permission_level FROM conversation_run_command_permissions WHERE run_id=?').get(id);
  async function decisionPermission(conversationId: string) {
    f.decide(conversationId, conversationId);
    const runId = await vi.waitFor(() => {
      const item = f.host.delivery.read([conversationId]).get(conversationId);
      if (item?.state !== 'delivered') throw new Error('Expected delivered choice');
      return item.runId;
    });
    await f.waitFor(conversationId, runId);
    return permission(runId);
  }
  expect(await decisionPermission(task.conversation_id)).toEqual({ permission_level: 'standard' });
  const personal = await f.send(task.conversation_id);
  await f.waitFor(task.conversation_id, personal.runId);
  expect(permission(personal.runId)).toEqual({ permission_level: 'full_access' });
  await f.eventStore.ensureConversation('ordinary', []);
  expect(await decisionPermission('ordinary')).toEqual({ permission_level: 'full_access' });
  await f.host.stop();
  hold.release();
  await f.idle(lead);
});

it.each(['lead', 'user'] as const)('%s 停止与另一方竞争，重启后只认促成取消的一方', async winner => {
  const hold = barrier();
  const stopped = barrier();
  const f = await open([{ ...answer('Lead'), assertCall: hold.wait }, { ...answer('Work'), assertCall: stopped.wait }], false);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('stop');
  const id = task.conversation_id;
  const runId = task.dispatch.run_id;
  if (!runId) throw new Error('Expected dispatch run');
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(2));
  // 主控和外部请求即使使用相同的原因文字，也必须能区分。取消后原执行尚未收尾。
  const byLead = () => f.command(lead, 'stop', task.id);
  const byUser = () => f.flow.cancelRun(runId, id, 'delegation_stop');
  const first = winner === 'lead' ? byLead() : byUser();
  await vi.waitFor(() => expect(f.db.prepare('SELECT status FROM runs WHERE id=?').get(runId)).toEqual({ status: 'cancelled' }));
  const second = winner === 'lead' ? byUser() : byLead();
  stopped.release();
  await Promise.all([first, second]);
  if (winner === 'user') {
    const retry = await f.command(lead, 'continue', task.id, '--request-id', 'before', '--prompt', 'Retry');
    expect(retry.stderr).toContain('stopped');
  }
  hold.release();
  await f.idle(lead);
  await close();
  const barrierForRetry = barrier();
  const next = await open([{ ...answer('Lead again'), assertCall: barrierForRetry.wait }, answer('New direction')], false);
  await next.send(lead);
  await vi.waitFor(() => expect(next.ai.getCalls()).toHaveLength(1));
  next.host.start();
  await next.host.refresh();
  expect(next.db.prepare(`SELECT id FROM conversation_deliveries WHERE source='delegation_result'`).all()).toHaveLength(winner === 'lead' ? 0 : 1);
  const retry = await next.command(lead, 'continue', task.id, '--request-id', 'retry', '--prompt', 'New direction');
  if (winner === 'user') {
    expect(retry.stderr).toContain('stopped');
    next.decide('blocked', id);
    await next.host.refresh();
    expect(next.host.delivery.read(['blocked']).get('blocked')).toEqual({ state: 'pending' });
    expect(next.count(id)).toBe(1);
  } else await next.waitFor(id, receipt.parse(JSON.parse(retry.stdout)).dispatch.run_id);
  await next.host.stop();
  barrierForRetry.release();
  await next.idle(lead);
});

it('用户运行收下两条续派，等待不唤醒，终态跨重启只提醒一次且不交出用户答复', async () => {
  const first = barrier();
  const review = barrier();
  const tool = blockedRead();
  const f = await open([{ ...answer('Lead'), assertCall: first.wait }, answer('Report'),
    { ...answer('Review'), assertCall: review.wait }, read, ask, answer('Personal reply')], true, [tool.tool]);
  await f.send(lead);
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(1));
  const task = await f.startTask('follow');
  const id = task.conversation_id;
  await f.waitFor(id, task.dispatch.run_id);
  first.release();
  await vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(3));
  const personal = await f.send(id);
  await tool.entered();
  for (const key of ['a', 'b']) {
    expect((await f.command(lead, 'continue', task.id, '--request-id', key, '--prompt', `Add ${key}`)).exitCode).toBe(0);
  }
  tool.finish();
  await f.waitFor(id, personal.runId, 'awaiting_user');
  expect(f.notices(id)).toHaveLength(3);
  expect(JSON.parse((await f.command(lead, 'show', task.id)).stdout)).toMatchObject({ started_by_delegation: false, run: null });
  expect((await f.command(lead, 'show', task.id, '--run-id', personal.runId)).exitCode).not.toBe(0);
  expect((await f.command(lead, 'stop', task.id)).exitCode).not.toBe(0);
  review.release();
  await f.idle(lead);
  await f.host.refresh();
  expect(f.count(lead)).toBe(2);
  await f.host.stop();
  await f.respond(id);
  await f.waitFor(id, personal.runId);
  await close();
  const resumed = await open([answer('Read before continuing'), answer('Another personal reply')]);
  await vi.waitFor(() => expect(resumed.notices(lead)).toHaveLength(2));
  await resumed.idle(lead);
  const notice = resumed.notices(lead)[1].content;
  expect(notice).toContain('user-initiated');
  expect(notice).toContain('must not be treated as a delegation result');
  expect(notice).toContain(`linnya conversations read ${id}`);
  expect(notice).not.toContain('Personal reply');
  await resumed.waitFor(id, (await resumed.send(id)).runId);
  await resumed.host.refresh();
  expect(resumed.count(lead)).toBe(3);
  expect(resumed.notices(lead)).toHaveLength(2);
});
