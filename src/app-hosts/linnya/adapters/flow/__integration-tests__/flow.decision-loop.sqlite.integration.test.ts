import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScriptedInferenceScript } from '@linnlabs/linnkit/testkit';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import { DelegationDispatchSchema } from '@app/schemas/conversation-delegations';
import { createLocalConversationDirectoryPort } from 'src/infra/adapters/conversation-files/local-directory';
import { createProjectLifecycle } from 'src/domains/projects';
import { DEFAULT_COMMAND_PERMISSION_SETTINGS, serializeCommandPermissionSettings } from 'src/domains/commands/features/permission-settings';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { z } from 'zod';
import type { BaseTool } from 'src/tools/types';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { createConversationLifecycleApplicationScope } from '../../../application/conversation-lifecycle';
import { prepareDecisionsCli } from '../../../application/core-cli/orchestration/prepareDecisionsCli';
import { prepareDelegationsCli } from '../../../application/core-cli/orchestration/prepareDelegationsCli';
import { readDecisionCaller } from '../../../application/core-cli/orchestration/readOriginRun';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { createConversationDecisionRuntime, createDecisionMaterialPinner } from '../../conversation-decisions';
import { createConversationDelegationRuntime } from '../../conversation-delegation';
import { createNodePhysicalFileReader } from '../../file-read';
import { SqliteConversationDirectoryCleanupJobPort } from '../../persistence/conversation-files';
import { subscribeConversationDecisions } from '../../persistence/conversation-decisions';
import { subscribeConversationDeliveries } from '../../persistence/conversation-delivery';
import { subscribeRunActivity } from '../../persistence/run-activity-signal';
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { Denied } from '../__test-helpers__/delegationScenario';

/** 派活、决策卡、送达与运行各有自己的测试；这里只证明它们接在一起时，一件事能从提出走到照办。 */
const LEAD = 'lead';
const CARD = ['create', '--title', '封面用哪一版', '--body', '更换封面，两版都可行',
  '--option', 'photo=照片版', '--option', 'plain=纯色版', '--recommend', 'plain'];
const receipt = z.object({ id: z.string(), conversation_id: z.string(), dispatch: DelegationDispatchSchema });
const answer = (text: string) => ({ contentChunks: [text] });

let directory: string;
const errors: unknown[] = [];
const gates: Array<() => void> = [];
/** 全局档位和各对话自己选的档位；派单之后用户可以再改。 */
let globalLevel: CommandPermissionLevel = 'standard';
const levels = new Map<string, CommandPermissionLevel>();
let close: (() => Promise<void>) | undefined;

function barrier() {
  let release: () => void = () => undefined;
  const promise = new Promise<void>(done => { release = done; });
  gates.push(release);
  return { release, wait: () => promise };
}

async function open(script: ScriptedInferenceScript, tools: BaseTool[] = []) {
  const f = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), script, tools, true, {
    commandPermissionSettings: {
      read: () => ({ status: 'found', serialized: serializeCommandPermissionSettings({ ...DEFAULT_COMMAND_PERMISSION_SETTINGS, permission_level: globalLevel }) }),
      write: () => { throw new Error('Unexpected global change'); },
    },
    readConversationCommandPermission: id => ({ permission_level: levels.get(id) ?? null, revision: levels.has(id) ? 1 : 0 }),
  });
  const projectId = createProjectLifecycle(f.db).create({ name: '改版' });
  const host = createConversationDelegationRuntime({
    db: f.db, flow: f.flow, approvals: { readControlPending: () => [] }, modelAvailable: () => true,
    onError: error => errors.push(error),
  });
  host.start();
  const fileReader = createNodePhysicalFileReader();
  const decisions = createConversationDecisionRuntime({
    db: f.db, fileReader,
    admission: createConversationLifecycleApplicationScope({
      cleanupJobs: new SqliteConversationDirectoryCleanupJobPort(f.db),
      directories: createLocalConversationDirectoryPort({ storageRoot: join(directory, 'files') }),
      facts: { exists: async () => true, ensure: async () => undefined },
    }).workDirectoryAdmission,
    collaborators: { delegations: host.reader, deliveries: host.delivery },
  });
  close = async () => {
    await host.stop();
    f.close();
    resetAgentRuntimeSingletonsForTest();
  };
  async function cli(conversationId: string, command: 'decisions' | 'delegations', args: string[]) {
    const run = (await f.flow.getActiveForegroundRun(conversationId)).run;
    if (!run) throw new Error(`No active run for ${conversationId}`);
    const initial = command === 'delegations'
      ? prepareDelegationsCli(args, directory, fileReader, () => host.commands)
      : await prepareDecisionsCli(args, directory, false, {
          decisions: () => decisions, pin: createDecisionMaterialPinner({ db: f.db, fileReader }), fileReader,
          readOrigin: (runId, id, sender) => readDecisionCaller(f.db, runId, id, sender),
        });
    const prepared = initial.status === 'requires_file' ? await initial.prepare() : initial;
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute({
      conversationId, projectId, agentRunId: run.run_id, signal: new AbortController().signal, hostContext: {},
    });
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout;
  }
  const send = (id: string, content: string, truncateFromMessageId?: string) => f.flow.nextDetached({
    conversation_id: id, project_id: projectId,
    new_events: [{ type: 'user_input', content, timestamp: Date.now(), source: 'user',
      ...(truncateFromMessageId ? { id: truncateFromMessageId } : {}) }],
    options: { promptKey: 'default', model_id: 'scripted-test-model', project_metadata: { id: projectId },
      ...(truncateFromMessageId ? { truncateFromMessageId } : {}) },
  });
  const calls = (count: number) => vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(count));
  return {
    ...f, host, decisions, cli, projectId, send, calls,
    async dispatchCover() {
      await send(LEAD, '把封面改好');
      await calls(1);
      return receipt.parse(JSON.parse(await cli(LEAD, 'delegations',
        ['start', '--agent', 'default', '--title', '封面', '--request-id', 'cover', '--prompt', '改封面'])));
    },
    async propose(worker: string) {
      const result = await cli(worker, 'decisions', CARD);
      const id = /dec_[0-9a-f]{12}/u.exec(result)?.[0];
      if (!id) throw new Error(`No decision id in ${result}`);
      return id;
    },
    prompt: (index: number) => JSON.stringify(f.ai.getCalls()[index].messages),
    idle: (id: string) => vi.waitFor(async () => expect((await f.flow.getActiveForegroundRun(id)).run).toBeNull()),
  };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-decision-loop-'));
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
});
afterEach(async () => {
  for (const release of gates.splice(0)) release();
  await close?.();
  close = undefined;
  globalLevel = 'standard';
  levels.clear();
  clearPluginRuntimeStateForTests();
  rmSync(directory, { recursive: true, force: true });
  expect(errors.splice(0)).toEqual([]);
});

it('被派的提卡后停下，主控被叫醒并转交用户，用户选定后原对话按选定继续，主控再收到结果', async () => {
  const [leadTurn, workerTurn, leadReview] = [barrier(), barrier(), barrier()];
  const f = await open([
    { ...answer('已派出'), assertCall: leadTurn.wait }, { ...answer('等你定封面'), assertCall: workerTurn.wait },
    { ...answer('已转给用户'), assertCall: leadReview.wait }, answer('纯色版封面已换好'), answer('收到'),
  ]);
  const task = await f.dispatchCover();
  const worker = task.conversation_id;
  await f.calls(2);
  const id = await f.propose(worker);
  expect((await f.decisions.listAwaitingUser())).toEqual([]);
  workerTurn.release();
  await f.idle(worker);
  leadTurn.release();

  await f.calls(3);
  expect(f.prompt(2)).toContain(task.id);
  expect(await f.cli(LEAD, 'decisions', ['list'])).toContain(id);
  await f.cli(LEAD, 'decisions', ['forward', id, '--recommendation', '建议纯色版，印刷更稳妥']);
  expect(await f.decisions.listAwaitingUser()).toMatchObject([{ id, conversation_id: worker, forward: { conversation_id: LEAD } }]);
  leadReview.release();
  await f.idle(LEAD);

  await f.decisions.answerAsUser(id, { option_id: 'plain', note: '字号放大', materials_revision: null });
  await f.calls(5);
  expect(f.prompt(3)).toContain('纯色版');
  expect(f.prompt(3)).toContain('字号放大');
  expect(f.prompt(3)).toContain('用户本人');
  await f.idle(worker);
  await f.idle(LEAD);
  expect((await f.decisions.listForConversation(worker))[0].answer).toMatchObject({ option_id: 'plain', answered_by: 'user', delivery: 'delivered' });
  expect(f.prompt(4)).toContain(task.id);
});

it.each([
  ['full_access', 'standard', '主控', 'standard'],
  ['full_access', 'standard', '用户本人', 'full_access'],
  ['standard', 'full_access', '主控', 'standard'],
  ['standard', 'full_access', '用户本人', 'standard'],
  ['standard', 'full_access', '显式续派', 'full_access'],
] as const)('派单后主控从 %s 调到 %s，%s触发的下一轮按 %s 继续', async (initial, changed, who, expected) => {
  globalLevel = 'full_access';
  levels.set(LEAD, initial);
  const [leadTurn, workerTurn, leadReview, workerReturn] = [barrier(), barrier(), barrier(), barrier()];
  const f = await open([
    { ...answer('已派出'), assertCall: leadTurn.wait }, { ...answer('等你定封面'), assertCall: workerTurn.wait },
    { ...answer('已处理'), assertCall: leadReview.wait }, { ...answer('封面已换好'), assertCall: workerReturn.wait }, answer('收到'),
  ]);
  const { conversation_id: worker, id: link } = await f.dispatchCover();
  await f.calls(2);
  const id = await f.propose(worker);
  levels.set(LEAD, changed);
  workerTurn.release();
  await f.idle(worker);
  leadTurn.release();
  await f.calls(3);
  if (who === '主控') await f.cli(LEAD, 'decisions', ['answer', id, '--option', 'plain']);
  else if (who === '显式续派') await f.cli(LEAD, 'delegations', ['continue', link, '--request-id', 'more', '--prompt', '再做一版']);
  else await f.decisions.answerAsUser(id, { option_id: 'plain', note: null, materials_revision: null });
  await f.calls(4);
  // 运行说明在终态后清掉，趁这一轮还在跑时读它冻结的档位。
  expect(f.db.prepare(`SELECT json_extract(d.descriptor_json,'$.commandPermission.snapshot.permission_level') AS level
    FROM agent_run_descriptors d JOIN runs ON runs.id=d.run_id WHERE runs.conversation_id=? AND runs.status='running'`).all(worker))
    .toEqual([{ level: expected }]);
  workerReturn.release();
  await f.idle(worker);
  leadReview.release();
  await f.calls(5);
  await f.idle(LEAD);
});

it('续派与代答同批送达，权限档位和内部数据访问权分别取交集', async () => {
  globalLevel = 'full_access';
  levels.set(LEAD, 'standard');
  const [leadTurn, workerTurn, workerReturn] = [barrier(), barrier(), barrier()];
  const f = await open([{ ...answer('已派出'), assertCall: leadTurn.wait },
    { ...answer('等你定封面'), assertCall: workerTurn.wait }, { ...answer('已完成'), assertCall: workerReturn.wait }]);
  const task = await f.dispatchCover();
  const worker = task.conversation_id;
  await f.calls(2);
  // 模型还在生成，没有下一批工具。续派和受限代答会在收口后进入同一个新运行。
  await f.cli(LEAD, 'delegations', ['continue', task.id, '--request-id', 'more', '--prompt', '再做一版']);
  createWorkspaceWriteTransaction(f.db, () => f.host.delivery.enqueueInTransaction({
    id: 'limited', conversationId: worker, source: 'decision_answer', timing: 'next_step', content: '主控选定纯色版',
    summary: { key: 'conversation.decision.notice.lead', params: { title: '封面', option: '纯色版' } },
    ceiling: { permission_level: 'full_access', internal_data_access: 'denied' },
  }))();
  workerTurn.release();
  await f.calls(3);
  const current = (await f.flow.getActiveForegroundRun(worker)).run;
  if (!current) throw new Error('Missing the follow-up run');
  expect((await f.runtime.runDescriptors?.load(current.run_id))?.commandPermission).toMatchObject({
    snapshot: { permission_level: 'standard', internal_data_access: 'denied' },
  });
  expect(f.prompt(2)).toContain('再做一版');
  expect(f.prompt(2)).toContain('主控选定纯色版');
  await f.host.stop();
  workerReturn.release();
  leadTurn.release();
  await Promise.all([LEAD, worker].map(f.idle));
});

it('命令被拒后 Agent 换个做法请用户选，用户的答复照常让对话继续', async () => {
  const turn = barrier();
  const f = await open([{ toolCalls: [{ name: 'shell', arguments: {} }] },
    { ...answer('Asked for another way'), assertCall: turn.wait }, answer('Took option two')], [new Denied()]);
  await f.send(LEAD, '改封面');
  await f.calls(2);
  const id = await f.propose(LEAD);
  turn.release();
  await f.idle(LEAD);
  await f.decisions.answerAsUser(id, { option_id: 'plain', note: null, materials_revision: null });
  await f.calls(3);
  await f.idle(LEAD);
  expect((await f.decisions.readCard(id))?.answer?.delivery).toBe('delivered');
  expect(f.db.prepare('SELECT id FROM runs WHERE conversation_id=?').all(LEAD)).toHaveLength(2);
});

it.each(['主控', '用户本人'])('被派对话的命令被拒后，%s作答只在本人表态时自动起轮', async who => {
  const [leadTurn, workerTurn] = [barrier(), barrier()];
  const f = await open([
    { ...answer('已派出'), assertCall: leadTurn.wait }, { toolCalls: [{ name: 'shell', arguments: {} }] },
    { ...answer('等你定封面'), assertCall: workerTurn.wait }, answer('按选择继续'),
  ], [new Denied()]);
  const task = await f.dispatchCover();
  const worker = task.conversation_id;
  await f.calls(3);
  const id = await f.propose(worker);
  workerTurn.release();
  await f.idle(worker);
  expect(JSON.parse(await f.cli(LEAD, 'delegations', ['show', task.id]))).toMatchObject({ run: { permission_denied: true } });
  const rounds = () => f.db.prepare('SELECT id FROM runs WHERE conversation_id=?').all(worker);
  if (who === '主控') {
    await f.cli(LEAD, 'decisions', ['answer', id, '--option', 'plain']);
    await f.host.refresh();
    expect(rounds()).toHaveLength(1);
    expect((await f.decisions.readCard(id))?.answer).toMatchObject({ answered_by: 'lead', delivery: 'pending' });
    await f.send(worker, '请按选定的方案继续');
  } else {
    await f.decisions.answerAsUser(id, { option_id: 'plain', note: null, materials_revision: null });
  }
  await f.calls(4);
  await f.idle(worker);
  expect(rounds()).toHaveLength(2);
  expect((await f.decisions.readCard(id))?.answer?.delivery).toBe('delivered');
  expect(f.prompt(3).split(id)).toHaveLength(2);
  await f.host.stop();
  leadTurn.release();
  await f.idle(LEAD);
});

it('空闲主控换角色和换回来都通知被派开放卡重读，待办与负责人同步变化', async () => {
  const [leadTurn, workerTurn] = [barrier(), barrier()];
  const f = await open([
    { ...answer('已派出'), assertCall: leadTurn.wait }, { ...answer('等你定封面'), assertCall: workerTurn.wait }, answer('收到'),
  ]);
  const { conversation_id: worker } = await f.dispatchCover();
  await f.calls(2);
  await f.propose(worker);
  workerTurn.release();
  await f.idle(worker);
  leadTurn.release();
  await f.calls(3);
  await f.idle(LEAD);
  await f.host.refresh();
  const activity = vi.fn(), decisions = vi.fn(), deliveries = vi.fn();
  const unsubscribe = [subscribeRunActivity(f.db, activity), subscribeConversationDecisions(f.db, decisions),
    subscribeConversationDeliveries(f.db, deliveries)];
  const switchRole = (role: string) => f.eventStore.updateSelectedAgent(LEAD, ConversationSelectedAgentIdSchema.parse(role), f.projectId);
  const owner = async () => (await f.decisions.listForConversation(worker))[0].responsible;
  try {
    expect(await owner()).toBe('lead');
    await switchRole('research_v1');
    expect(await owner()).toBe('user');
    expect(await f.decisions.listAwaitingUser()).toHaveLength(1);
    expect(decisions).toHaveBeenCalledTimes(1);
    await switchRole('default');
    expect(await owner()).toBe('lead');
    expect(await f.decisions.listAwaitingUser()).toEqual([]);
    expect(decisions).toHaveBeenCalledTimes(2);
    expect(activity).toHaveBeenCalledTimes(2);
    expect(deliveries).not.toHaveBeenCalled();
    await switchRole('default');
    await f.eventStore.updateSelectedAgent(worker, ConversationSelectedAgentIdSchema.parse('research_v1'), f.projectId);
    expect(decisions).toHaveBeenCalledTimes(2);
  } finally { unsubscribe.forEach(stop => stop()); }
});

it('用户改写提问后，被删掉的卡和它还没送出的答复都不再出现', async () => {
  const turn = barrier();
  const f = await open([{ ...answer('先做别的'), assertCall: turn.wait }, answer('按新要求做')]);
  const root = await f.send('chat', '换封面');
  await f.calls(1);
  const id = await f.propose('chat');
  await f.decisions.answerAsUser(id, { option_id: 'photo', note: null, materials_revision: null });
  expect((await f.decisions.listForConversation('chat'))[0].answer?.delivery).toBe('pending');
  const stopped = f.flow.cancelRun(root.runId, 'chat', 'user_stop');
  turn.release();
  await stopped;
  await f.idle('chat');

  const asked = f.db.prepare<[], { id: string }>("SELECT id FROM events WHERE type = 'user_input'").get();
  if (!asked) throw new Error('Missing the original question');
  await f.send('chat', '不换封面了，改目录', asked.id);
  await f.calls(2);
  await f.idle('chat');
  expect(await f.decisions.listForConversation('chat')).toEqual([]);
  expect(f.prompt(1)).not.toContain('照片版');
  expect(f.host.delivery.read([`decision-answer:${id}`]).get(`decision-answer:${id}`)).toEqual({ state: 'cancelled' });
});
