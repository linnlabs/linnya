import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScriptedInferenceScript } from '@linnlabs/linnkit/testkit';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import { DelegationDispatchSchema } from '@app/schemas/conversation-delegations';
import { createLocalConversationDirectoryPort } from 'src/infra/adapters/conversation-files/local-directory';
import { createProjectLifecycle } from 'src/domains/projects';
import { DEFAULT_COMMAND_PERMISSION_SETTINGS, serializeCommandPermissionSettings } from 'src/domains/commands/features/permission-settings';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { z } from 'zod';
import { createConversationLifecycleApplicationScope } from '../../../application/conversation-lifecycle';
import { prepareDecisionsCli } from '../../../application/core-cli/orchestration/prepareDecisionsCli';
import { prepareDelegationsCli } from '../../../application/core-cli/orchestration/prepareDelegationsCli';
import { readOriginRun } from '../../../application/core-cli/orchestration/readOriginRun';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { createConversationDecisionRuntime, createDecisionMaterialPinner } from '../../conversation-decisions';
import { createConversationDelegationRuntime } from '../../conversation-delegation';
import { createNodePhysicalFileReader } from '../../file-read';
import { SqliteConversationDirectoryCleanupJobPort } from '../../persistence/conversation-files';
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';

/** 派活、决策卡、送达与运行各有自己的测试；这里只证明它们接在一起时，一件事能从提出走到照办。 */
const LEAD = 'lead';
const CARD = ['create', '--title', '封面用哪一版', '--change', '更换封面', '--reason', '两版都可行',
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

async function open(script: ScriptedInferenceScript) {
  const f = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), script, [], true, {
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
    const prepared = command === 'delegations'
      ? prepareDelegationsCli(args, directory, fileReader, () => host.commands)
      : prepareDecisionsCli(args, directory, {
          decisions: () => decisions, pin: createDecisionMaterialPinner({ db: f.db, fileReader }), fileReader,
          readOrigin: (runId, id) => readOriginRun(f.db, runId, id),
        });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute({
      conversationId, projectId, agentRunId: run.run_id, signal: new AbortController().signal, hostContext: {},
    });
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout;
  }
  return {
    ...f, host, decisions, cli,
    send: (id: string, content: string, truncateFromMessageId?: string) => f.flow.nextDetached({
      conversation_id: id, project_id: projectId,
      new_events: [{ type: 'user_input', content, timestamp: Date.now(), source: 'user',
        ...(truncateFromMessageId ? { id: truncateFromMessageId } : {}) }],
      options: { promptKey: 'default', model_id: 'scripted-test-model', project_metadata: { id: projectId },
        ...(truncateFromMessageId ? { truncateFromMessageId } : {}) },
    }),
    calls: (count: number) => vi.waitFor(() => expect(f.ai.getCalls()).toHaveLength(count)),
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
  await f.send(LEAD, '把封面改好');
  await f.calls(1);
  const task = receipt.parse(JSON.parse(await f.cli(LEAD, 'delegations',
    ['start', '--agent', 'default', '--title', '封面', '--request-id', 'cover', '--prompt', '改封面'])));
  const worker = task.conversation_id;
  await f.calls(2);
  const id = /dec_[0-9a-f]{12}/u.exec(await f.cli(worker, 'decisions', CARD))?.[0] ?? '';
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

  await f.decisions.answerAsUser(id, { option_id: 'plain', note: '字号放大', accept_changed_materials: false });
  await f.calls(5);
  expect(f.prompt(3)).toContain('纯色版');
  expect(f.prompt(3)).toContain('字号放大');
  expect(f.prompt(3)).toContain('用户本人');
  await f.idle(worker);
  await f.idle(LEAD);
  expect((await f.decisions.listForConversation(worker))[0].answer).toMatchObject({ option_id: 'plain', answered_by: 'user', delivery: 'delivered' });
  expect(f.prompt(4)).toContain(task.id);
});

it.each([['主控', 'standard'], ['用户本人', 'full_access']])('派单后主控被调低权限，%s答复决策卡时被派对话按 %s 继续', async (who, expected) => {
  globalLevel = 'full_access';
  const [leadTurn, workerTurn, leadReview, workerReturn] = [barrier(), barrier(), barrier(), barrier()];
  const f = await open([
    { ...answer('已派出'), assertCall: leadTurn.wait }, { ...answer('等你定封面'), assertCall: workerTurn.wait },
    { ...answer('已处理'), assertCall: leadReview.wait }, { ...answer('封面已换好'), assertCall: workerReturn.wait }, answer('收到'),
  ]);
  await f.send(LEAD, '把封面改好');
  await f.calls(1);
  const { conversation_id: worker } = receipt.parse(JSON.parse(await f.cli(LEAD, 'delegations',
    ['start', '--agent', 'default', '--title', '封面', '--request-id', 'cover', '--prompt', '改封面'])));
  await f.calls(2);
  const id = /dec_[0-9a-f]{12}/u.exec(await f.cli(worker, 'decisions', CARD))?.[0] ?? '';
  levels.set(LEAD, 'standard');
  workerTurn.release();
  await f.idle(worker);
  leadTurn.release();
  await f.calls(3);
  if (who === '主控') await f.cli(LEAD, 'decisions', ['answer', id, '--option', 'plain']);
  else await f.decisions.answerAsUser(id, { option_id: 'plain', note: null, accept_changed_materials: false });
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

it('用户改写提问后，被删掉的卡和它还没送出的答复都不再出现', async () => {
  const turn = barrier();
  const f = await open([{ ...answer('先做别的'), assertCall: turn.wait }, answer('按新要求做')]);
  const root = await f.send('chat', '换封面');
  await f.calls(1);
  const id = /dec_[0-9a-f]{12}/u.exec(await f.cli('chat', 'decisions', CARD))?.[0] ?? '';
  await f.decisions.answerAsUser(id, { option_id: 'photo', note: null, accept_changed_materials: false });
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
