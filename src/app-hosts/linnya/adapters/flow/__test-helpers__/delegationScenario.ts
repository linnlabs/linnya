import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { z } from 'zod';
import type { CommandApprovalPendingProjectionV1, CommandPermissionLevel } from '@app/schemas/commands';
import { DelegationDispatchSchema } from '@app/schemas/conversation-delegations';
import type { ScriptedInferenceScript } from '@linnlabs/linnkit/testkit';
import { DEFAULT_COMMAND_PERMISSION_SETTINGS, serializeCommandPermissionSettings } from 'src/domains/commands/features/permission-settings';
import { createProjectLifecycle } from 'src/domains/projects';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { BaseTool, type ToolContext } from 'src/tools/types';
import { prepareDelegationsCli } from '../../../application/core-cli/orchestration/prepareDelegationsCli';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { createConversationDelegationRuntime } from '../../conversation-delegation';
import { createNodePhysicalFileReader } from '../../file-read';
import { createDurableFlowHarness, installRecoveryModelFixture } from './createDurableFlowHarness';

/** 主控与被派对话共用的真实环境：工作区 SQLite、Flow、派活运行时和脚本模型。 */
export const lead = 'lead';
/** 每个用例重置。重启场景在同一用例内多次 open，共用目录与项目。 */
export const scenario = { directory: '', projectId: '', modelAvailable: true };
const errors: unknown[] = [];
const gates: Array<() => void> = [];
export const levels = new Map<string, CommandPermissionLevel>();
export const answer = (text: string) => ({ contentChunks: [text] });
export const ask = { toolCalls: [{ name: 'ask', arguments: { questions: [{ id: 'choice', type: 'text', question: 'Which chapter?' }] } }] };
export const receipt = z.object({ id: z.string(), conversation_id: z.string(), dispatch: DelegationDispatchSchema });
export function barrier() {
  let release: () => void = () => { throw new Error('Missing barrier'); };
  const promise = new Promise<void>(done => { release = () => { done(); }; });
  gates.push(release);
  return { release, wait: () => promise };
}
let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
let host: ReturnType<typeof createConversationDelegationRuntime> | undefined;
export async function close() {
  await host?.stop();
  host = undefined;
  fixture?.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();
}
export async function open(script: ScriptedInferenceScript, start = true, tools: BaseTool[] = [], globalLevel: CommandPermissionLevel = 'standard') {
  const f = fixture = await createDurableFlowHarness(join(scenario.directory, 'workspace.sqlite'), script, [new AskTool(), ...tools], true, {
    commandPermissionSettings: {
      read: () => ({ status: 'found', serialized: serializeCommandPermissionSettings({ ...DEFAULT_COMMAND_PERMISSION_SETTINGS, permission_level: globalLevel }) }),
      write: () => { throw new Error('Unexpected global change'); },
    },
    readConversationCommandPermission(id) { return { permission_level: levels.get(id) ?? null, revision: levels.has(id) ? 1 : 0 }; },
  });
  if (!scenario.projectId) scenario.projectId = createProjectLifecycle(f.db).create({ name: 'Delegated work' });
  const pending: CommandApprovalPendingProjectionV1[] = [];
  const approvals = { readControlPending: (id: string) => pending.filter(item => item.conversation_id === id) };
  const runtime = host = createConversationDelegationRuntime({ db: f.db, flow: f.flow, approvals,
    modelAvailable: () => scenario.modelAvailable, onError: error => errors.push(error) });
  if (start) runtime.start();
  async function send(id: string, prompt = 'User request', scheduled = false) {
    return f.flow.nextDetached({ conversation_id: id, project_id: scenario.projectId,
      new_events: [{ type: 'user_input', content: prompt, timestamp: Date.now(), source: 'user' }],
      options: { promptKey: scheduled ? 'scheduled_default' : 'default', model_id: 'scripted-test-model',
        project_metadata: { id: scenario.projectId }, ...(scheduled ? { scheduled_run: {
          task_id: 'task', task_run_id: 'scheduled-run', planned_at: Date.now(),
        } } : {}) } });
  }
  function decide(id: string, conversationId: string) {
    createWorkspaceWriteTransaction(f.db, () => runtime.delivery.enqueueInTransaction({ id, conversationId,
      source: 'decision_answer', timing: 'next_step', content: 'User selected option two', summary: { key: 'decision.choice', params: {} } }))();
    runtime.delivery.poke(conversationId);
  }
  async function respond(id: string) {
    const pending = (await f.flow.getActiveForegroundRun(id)).run?.pending_interaction;
    if (!pending) throw new Error('Missing ask');
    const response = { answers: { choice: '1' } };
    await f.flow.respondInteractionDetached({ ...pending, conversation_id: id, project_id: scenario.projectId, tool_name: 'ask',
      observation: '1', data: response, interaction_status: 'submitted', interaction_submitted_at: Date.now(), interaction_response: response });
  }
  async function command(id: string, ...args: string[]) {
    const run = (await f.flow.getActiveForegroundRun(id)).run;
    if (!run) throw new Error(`No active run for ${id}`);
    const prepared = prepareDelegationsCli(args, scenario.directory, createNodePhysicalFileReader(), () => runtime.commands);
    return prepared.status === 'completed' ? prepared.result : prepared.plan.execute({ conversationId: id, projectId: scenario.projectId,
      agentRunId: run.run_id, signal: new AbortController().signal, hostContext: {} });
  }
  async function startTask(request: string, prompt = 'Work independently') {
    const result = await command(lead, 'start', '--agent', 'default', '--title', request, '--request-id', request, '--prompt', prompt);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return receipt.parse(JSON.parse(result.stdout));
  }
  function waitFor(id: string, runId: string | null, status = 'completed') {
    if (!runId) throw new Error('No run was admitted.');
    return vi.waitFor(async () => expect((await f.flow.getForegroundRunSettlement(id, runId)).run?.status).toBe(status));
  }
  function count(id: string) { return f.db.prepare<[string], { n: number }>('SELECT count(*) AS n FROM runs WHERE conversation_id=?').get(id)?.n; }
  function notices(id: string) { return f.db.prepare<[string], { content: string }>(`SELECT json_extract(payload,'$.content') AS content
    FROM events e JOIN runs r ON r.id=e.run_id WHERE r.conversation_id=? AND e.type='context_injection' ORDER BY e.rowid`).all(id); }
  async function idle(id: string) { await vi.waitFor(async () => expect((await f.flow.getActiveForegroundRun(id)).run).toBeNull()); }
  return { ...f, host: runtime, send, decide, respond, command, startTask, waitFor, count, notices, idle, pending, approvals };
}

export class Denied extends BaseTool {
  readonly name = 'shell';
  readonly description = 'Denied command fixture';
  readonly parameters = { type: 'object' as const, properties: {}, required: [] };
  async run() {
    return JSON.stringify({ data: { status: 'rejected', code: 'approval_denied', presentationText: 'Rejected' }, observation: 'Rejected' });
  }
}

export function blockedRead() {
  const entered = barrier();
  const finish = barrier();
  class Read extends BaseTool {
    readonly name = 'read_file';
    readonly description = 'Read fixture';
    readonly parameters = { type: 'object' as const, properties: {}, required: [] };
    async run(_args: Record<string, unknown>, context: ToolContext) {
      entered.release();
      const signal = context.abortSignal;
      if (!signal) throw new Error('Expected an abortable tool');
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        void finish.wait().then(resolve);
      });
      return 'Read completed';
    }
  }
  return { tool: new Read(), entered: entered.wait, finish: finish.release };
}
export const read = { toolCalls: [{ name: 'read_file', arguments: {} }] };

/** 每个文件调用一次：登记隔离目录、模型夹具和收尾断言。 */
export function installDelegationScenario() {
  beforeEach(() => {
    scenario.directory = mkdtempSync(join(tmpdir(), 'linnya-delegations-'));
    scenario.projectId = '';
    scenario.modelAvailable = true;
    setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
    installRecoveryModelFixture();
  });
  afterEach(async () => {
    for (const release of gates.splice(0)) release();
    await close();
    levels.clear();
    clearPluginRuntimeStateForTests();
    vi.restoreAllMocks();
    rmSync(scenario.directory, { recursive: true, force: true });
    expect(errors.splice(0)).toEqual([]);
  });
}
