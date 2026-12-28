import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import type { ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import { createProjectLifecycle } from 'src/domains/projects';
import { createSqliteCustomAgents } from 'src/domains/custom-agents';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { customAgentPromptKey } from '../../../agent-registry/userAgentIdentity';
import { findRegisteredAgentDefinitionByPromptKey } from '../../../agent-registry/agentDefinitionResolver';
import { AgentInvokeRequestSchema } from '../../../context/agent/schemas';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { DEFAULT_COMMAND_PERMISSION_SETTINGS, serializeCommandPermissionSettings } from 'src/domains/commands/features/permission-settings';
import type { CommandPermissionSettingsPort } from 'src/domains/commands/ports';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { createConversationCommandPermissions, type ConversationCommandPermissions } from '../../../application/conversation-command-permissions';
import { createScheduledTasks } from '../../../application/scheduled-tasks';
import { prepareSchedulesCli } from '../../../application/core-cli/orchestration/prepareSchedulesCli';
import { SqliteConversationCommandPermissions } from '../../persistence/conversation-command-permissions/sqliteConversationCommandPermissions';
import { SqliteUiProjectionApplier } from '../../persistence/event-store/ui-projection/sqliteApplier';
import { createConversationActivityPorts } from '../../persistence/run-registry';
import { createSqliteScheduledTasks } from '../../persistence/scheduled-tasks/sqliteScheduledTasks';
import { createScheduledTaskExecution } from '../../scheduled-tasks/createScheduledTaskExecution';
import { APPLICATION_RESTART_PAUSE_REASON } from '../../../application/run-resumption';
import { createDurableFlowHarness, installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { BaseTool, type ToolContext } from 'src/tools/types';

type ScheduledFlowOwner = {
  f: Awaited<ReturnType<typeof createDurableFlowHarness>>;
  schedules: ReturnType<typeof createScheduledTasks>;
  store: ReturnType<typeof createSqliteScheduledTasks>;
  projectId: string;
  notifications: ScheduledTaskNotification[];
  failures: unknown[];
  now: () => number;
  advance: (ms: number) => void;
};

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

async function openScheduledFlowOwner(input: {
  directory: string;
  dbPath: string;
  turns: Parameters<typeof createDurableFlowHarness>[1];
  tools?: Parameters<typeof createDurableFlowHarness>[2];
  projectId?: string;
  initialNow?: number;
}): Promise<ScheduledFlowOwner> {
  const failures: unknown[] = [];
  const notifications: ScheduledTaskNotification[] = [];
  let permissions: ConversationCommandPermissions | undefined;
  const globalSettings: CommandPermissionSettingsPort = {
    read: () => ({ status: 'found', serialized: serializeCommandPermissionSettings(DEFAULT_COMMAND_PERMISSION_SETTINGS) }),
    write: () => { throw new Error('Scheduled admission must not change global settings'); },
  };
  const f = await createDurableFlowHarness(input.dbPath, input.turns, input.tools ?? [], true, {
    commandPermissionSettings: globalSettings,
    readConversationCommandPermission(id) {
      if (!permissions) throw new Error('Schedule permission port was not installed');
      return permissions.readSelection(id);
    },
  });
  permissions = createConversationCommandPermissions({
    store: new SqliteConversationCommandPermissions(f.db, fact => new SqliteUiProjectionApplier(f.db).projectCommandPermissionChange(fact)),
    globalSettings,
    admission: { async withAdmission(request, admitted) {
      return admitted({ identity: deriveConversationWorkDirectoryIdentity(request.conversationId), status: 'existing', absolutePath: input.directory });
    } },
    onFailure: error => failures.push(error),
  });
  const projectId = input.projectId ?? createProjectLifecycle(f.db).create({ name: 'Scheduled flow' });
  const store = createSqliteScheduledTasks(f.db);
  let now = input.initialNow ?? Date.parse('2026-11-23T11:59:00Z');
  const schedules = createScheduledTasks({
    store, schedulerEnabled: true, now: () => now, timezone: () => 'UTC',
    projectExists: id => id === projectId,
    defaultModel: () => 'scripted-test-model',
    modelAvailable: id => id === 'scripted-test-model',
    customAgent: () => null,
    execution: createScheduledTaskExecution({
      flow: { start: request => f.flow.nextDetached(request), stop: (runId, conversationId, reason) => f.flow.cancelRun(runId, conversationId, reason) },
      history: { updateConversationSelectedAgent: (id, agent, project) => f.eventStore.updateSelectedAgent(id, agent, project) },
      permissions, activity: createConversationActivityPorts(f.db, { readControlPending: () => [] }),
    }),
    settings: { read: () => ({ max_concurrent_runs: 1 }), write() {} },
    usage: () => null, storage: () => null, publish() {},
    notify: async event => { notifications.push(event); },
    logError: (_message, error) => failures.push(error),
  });
  return {
    f, schedules, store, projectId, notifications, failures,
    now: () => now,
    advance: ms => { now += ms; },
  };
}

function hangingRead(entered: () => void): BaseTool {
  return new class extends BaseTool {
    readonly name = 'read_file';
    readonly description = 'Wait until the run is stopped';
    readonly parameters = { type: 'object' as const, properties: {}, required: [] };
    async run(_args: Record<string, unknown>, context: ToolContext): Promise<string> {
      const signal = context.abortSignal;
      if (!signal) throw new Error('Expected execution abort signal');
      entered();
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
      });
    }
  }();
}

it('uses real Flow admission to freeze the scheduled identity, model and permission in SQLite and rejects recursive CLI writes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-scheduled-flow-'));
  const modelId = 'scripted-test-model';
  const restore = installRecoveryModelFixture();
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  let releaseModel: (() => void) | undefined;
  const modelMayFinish = new Promise<void>(resolve => { releaseModel = resolve; });
  let permissions: ConversationCommandPermissions | undefined;
  const globalSettings: CommandPermissionSettingsPort = {
    read: () => ({ status: 'found', serialized: serializeCommandPermissionSettings(DEFAULT_COMMAND_PERMISSION_SETTINGS) }),
    write: () => { throw new Error('Scheduled admission must not change global settings'); },
  };
  let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
  let tasks: ReturnType<typeof createScheduledTasks> | undefined;
  const failures: unknown[] = [];
  try {
    const f = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [{
      assertCall: () => modelMayFinish, contentChunks: ['Scheduled answer'], finishReason: 'stop',
    }], [], true, {
      commandPermissionSettings: globalSettings,
      readConversationCommandPermission(id) {
        if (!permissions) throw new Error('Schedule permission port was not installed');
        return permissions.readSelection(id);
      },
    });
    fixture = f;
    permissions = createConversationCommandPermissions({
      store: new SqliteConversationCommandPermissions(f.db, fact => new SqliteUiProjectionApplier(f.db).projectCommandPermissionChange(fact)),
      globalSettings,
      admission: { async withAdmission(request, admitted) {
        return admitted({ identity: deriveConversationWorkDirectoryIdentity(request.conversationId), status: 'existing', absolutePath: directory });
      } },
      onFailure: error => failures.push(error),
    });
    const projectId = createProjectLifecycle(f.db).create({ name: 'Scheduled work' });
    let now = Date.parse('2026-11-23T11:59:00Z');
    const store = createSqliteScheduledTasks(f.db);
    const customAgents = createSqliteCustomAgents(f.db, {
      reservedNames: () => [], now: () => Date.now(), newId: () => 'custom-cli-agent',
    });
    const schedules = createScheduledTasks({ store, schedulerEnabled: true, now: () => now, timezone: () => 'UTC',
      projectExists: id => id === projectId, defaultModel: () => modelId, modelAvailable: id => id === modelId,
      customAgent: agentId => {
        const current = customAgents.read(agentId);
        if (current.status !== 'ok') return null;
        const { model } = current.agent.definition;
        return { fixedModelId: model.kind === 'fixed' ? model.modelConfigId : null };
      },
      execution: createScheduledTaskExecution({
        flow: { start: request => f.flow.nextDetached(request), stop: (runId, conversationId, reason) => f.flow.cancelRun(runId, conversationId, reason) },
        history: { updateConversationSelectedAgent: (id, agent, project) => f.eventStore.updateSelectedAgent(id, agent, project) },
        permissions, activity: createConversationActivityPorts(f.db, { readControlPending: () => [] }),
      }),
      settings: { read: () => ({ max_concurrent_runs: 1 }), write() {} },
      usage: () => null, storage: () => null, publish() {}, notify: async () => {}, logError: (_message, error) => failures.push(error),
    });
    tasks = schedules;
    const created = await schedules.create({ project_id: projectId, name: 'Research brief', prompt: 'Summarize the project notes.',
      agent: 'research', model_config_id: null, schedule: { kind: 'daily', time: '12:00' },
      missed_policy: 'run_latest', permission_level: 'read_only' });
    if (!created.ok) throw new Error(created.message);
    schedules.lifecycle.start();
    await schedules.tick();
    now += 60_000;
    await schedules.tick();
    const run = store.pendingRuns()[0];
    if (!run?.run_id || !run.conversation_id) throw new Error(`Flow did not admit the run: ${String(failures[0])}`);
    const descriptor = await f.runtime.runDescriptors?.load(run.run_id);
    expect(descriptor).toMatchObject({
      agentSpec: { id: 'scheduled_research' },
      options: { scheduled_run: { task_id: created.task.id, task_run_id: run.id, planned_at: now } },
      request: { model_id: modelId, project_metadata: { id: projectId, name: 'Scheduled work' }, researchScope: { task_type: 'open' }, frozenSystemPrompt: expect.stringContaining('Actual start: 2026-11-23T12:00:00.000Z') },
      executorLocal: { lockRequestedModelId: true },
      commandPermission: { status: 'available', snapshot: { permission_level: 'read_only', source: 'conversation_setting' } },
    });
    expect(descriptor?.request.availableTools).not.toContain('ask');
    expect(descriptor?.request.availableTools).not.toContain('skill_manage');
    expect((await f.eventStore.getConversationMetadata(run.conversation_id))?.selected_agent_id)
      .toBe(ConversationSelectedAgentIdSchema.parse('research_v1'));

    f.db.prepare("INSERT INTO runs (id, conversation_id, kind, status, parent_run_id, start_ts) VALUES (?, ?, 'agent', 'completed', ?, ?)")
      .run('child-scheduled-test', run.conversation_id, run.run_id, now);
    const cli = prepareSchedulesCli({ db: f.db, environment: 'agent_shell', readTasks: () => schedules,
      argv: ['create', '--name', 'Self-replicating task', '--prompt', 'Example', '--cron', '0 * * * *'] });
    if (cli.status !== 'ready') throw new Error('Expected a write plan');
    expect(cli.plan.access.internalDataAccess).toBe('write');
    for (const agentRunId of [run.run_id, 'child-scheduled-test']) {
      const result = await cli.plan.execute({ projectId, conversationId: run.conversation_id, agentRunId,
        hostContext: {}, signal: new AbortController().signal });
      expect(result).toMatchObject({ exitCode: 77, stderr: expect.stringContaining('scheduled_run_write_forbidden') });
    }
    const customAgent = customAgents.create({
      definition: {
        name: 'Scheduled Writer', description: 'Writes scheduled notes.', systemPrompt: 'CLI CUSTOM PROMPT',
        icon: { kind: 'text', text: 'S' }, color: { background: 'blue', tone: 'soft', glyph: null }, skills: { mode: 'all' },
        model: { kind: 'inherit' }, permissionCap: 'inherit', invocable: true, canDelegate: false, projectIds: [],
      },
      changedBy: { kind: 'user' },
    });
    if (customAgent.status !== 'ok') throw new Error('Unable to create scheduled custom agent');
    const originRunId = 'cli-origin-run';
    const originConversationId = run.conversation_id;
    f.db.prepare("INSERT INTO runs (id, conversation_id, kind, status, parent_run_id, start_ts) VALUES (?, ?, 'agent', 'completed', NULL, ?)")
      .run(originRunId, originConversationId, now);
    if (!descriptor) throw new Error('Missing scheduled run descriptor');
    const brandedOriginRunId = RunIdSchema.parse(originRunId);
    await f.runtime.runDescriptors?.insert({
      ...descriptor,
      runId: brandedOriginRunId,
      conversationId: originConversationId,
      options: { ...descriptor.options, scheduled_run: undefined },
      runContext: { ...descriptor.runContext, runId: brandedOriginRunId, rootRunId: brandedOriginRunId },
    });
    const runCli = async (argv: string[]) => {
      const prepared = prepareSchedulesCli({ db: f.db, argv, environment: 'agent_shell', readTasks: () => schedules, readCustomAgents: () => customAgents });
      if (prepared.status !== 'ready') throw new Error('Expected a schedule plan');
      return prepared.plan.execute({
        projectId, conversationId: originConversationId, agentRunId: originRunId,
        hostContext: {}, signal: new AbortController().signal,
      });
    };
    const byName = await runCli(['update', created.task.id, '--agent', 'Scheduled Writer']);
    expect(byName).toMatchObject({ exitCode: 0, stderr: '' });
    expect(JSON.parse(byName.stdout)).toMatchObject({
      agent: `custom:${customAgent.agent.id}`, agent_name: 'Scheduled Writer',
    });
    const byId = await runCli(['update', created.task.id, '--agent', customAgent.agent.id]);
    expect(byId).toMatchObject({ exitCode: 0, stderr: '' });
    expect(JSON.parse(byId.stdout)).toMatchObject({ agent: `custom:${customAgent.agent.id}` });
    const listed = await runCli(['list']);
    expect(listed).toMatchObject({ exitCode: 0, stderr: '' });
    expect(listed.stdout).toContain(`custom:${customAgent.agent.id}`);
    expect(listed.stdout).toContain('Scheduled Writer');
    const shown = await runCli(['show', created.task.id]);
    expect(shown).toMatchObject({ exitCode: 0, stderr: '' });
    expect(JSON.parse(shown.stdout)).toMatchObject({
      agent: `custom:${customAgent.agent.id}`, agent_name: 'Scheduled Writer',
    });
    const missing = await runCli(['update', created.task.id, '--agent', 'Missing Agent']);
    expect(missing).toMatchObject({ exitCode: 1, stdout: '' });
    expect(missing.stderr).toContain('not_found');
    expect(missing.stderr).toContain('Scheduled Writer');
    expect(missing.stderr).toContain('default');
    expect(customAgents.delete({ id: customAgent.agent.id }).status).toBe('ok');
    const deleted = await runCli(['update', created.task.id, '--agent', 'Scheduled Writer']);
    expect(deleted).toMatchObject({ exitCode: 1, stdout: '' });
    expect(deleted.stderr).toContain('agent_unavailable');
    expect(deleted.stderr).toContain('Scheduled Writer');

    releaseModel?.();
    await vi.waitFor(async () => {
      await schedules.tick();
      expect(store.readRunAt(created.task.id, now)).toMatchObject({ status: 'completed', conversation_id: run.conversation_id });
    });
    expect(failures).toEqual([]);
  } finally {
    releaseModel?.();
    await tasks?.lifecycle.stop();
    fixture?.close();
    resetAgentRuntimeSingletonsForTest();
    clearPluginRuntimeStateForTests();
    restore();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('runs a user agent scheduled task with the unattended role, fixed model, lower permission cap and no delegation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-scheduled-custom-'));
  const modelId = 'scripted-test-model';
  const fixedModelId = 'fixed-scheduled-model';
  const restore = installRecoveryModelFixture();
  const scripted = modelCatalog.getModel(modelId);
  if (!scripted) throw new Error('Missing scripted model fixture');
  const fixed: ModelConfig = { ...scripted, id: fixedModelId, model_name: fixedModelId, display_name: 'Fixed scheduled' };
  vi.mocked(modelCatalog.getModel).mockImplementation(id =>
    id === fixedModelId ? fixed : id === modelId ? scripted : undefined);
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  let releaseModel: (() => void) | undefined;
  const modelMayFinish = new Promise<void>(resolve => { releaseModel = resolve; });
  let permissions: ConversationCommandPermissions | undefined;
  const globalSettings: CommandPermissionSettingsPort = {
    read: () => ({ status: 'found', serialized: serializeCommandPermissionSettings(DEFAULT_COMMAND_PERMISSION_SETTINGS) }),
    write: () => { throw new Error('Scheduled admission must not change global settings'); },
  };
  let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
  let tasks: ReturnType<typeof createScheduledTasks> | undefined;
  const failures: unknown[] = [];
  try {
    const f = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [{
      assertCall: () => modelMayFinish, contentChunks: ['Custom scheduled answer'], finishReason: 'stop',
    }], [], true, {
      commandPermissionSettings: globalSettings,
      readConversationCommandPermission(id) {
        if (!permissions) throw new Error('Schedule permission port was not installed');
        return permissions.readSelection(id);
      },
    });
    fixture = f;
    permissions = createConversationCommandPermissions({
      store: new SqliteConversationCommandPermissions(f.db, fact => new SqliteUiProjectionApplier(f.db).projectCommandPermissionChange(fact)),
      globalSettings,
      admission: { async withAdmission(request, admitted) {
        return admitted({ identity: deriveConversationWorkDirectoryIdentity(request.conversationId), status: 'existing', absolutePath: directory });
      } },
      onFailure: error => failures.push(error),
    });
    const projectId = createProjectLifecycle(f.db).create({ name: 'Scheduled custom work' });
    let now = Date.parse('2026-11-23T11:59:00Z');
    const store = createSqliteScheduledTasks(f.db);
    const customAgents = createSqliteCustomAgents(f.db, {
      reservedNames: () => [], now: () => Date.now(), newId: () => 'custom-scheduled-agent',
    });
    const createdAgent = customAgents.create({
      definition: {
        name: 'Nightly Reviewer', description: 'Reviews the day.', systemPrompt: 'USER SCHEDULED SYSTEM PROMPT',
        icon: { kind: 'text', text: 'N' }, color: { background: 'blue', tone: 'soft', glyph: null }, skills: { mode: 'all' },
        model: { kind: 'fixed', modelConfigId: fixedModelId }, permissionCap: 'read_only',
        invocable: true, canDelegate: false, projectIds: [],
      },
      changedBy: { kind: 'user' },
    });
    if (createdAgent.status !== 'ok') throw new Error('Unable to create custom scheduled agent');
    const schedules = createScheduledTasks({
      store, schedulerEnabled: true, now: () => now, timezone: () => 'UTC',
      projectExists: id => id === projectId,
      defaultModel: () => modelId,
      modelAvailable: id => id === modelId || id === fixedModelId,
      customAgent: agentId => {
        const current = customAgents.read(agentId);
        if (current.status !== 'ok') return null;
        const { model } = current.agent.definition;
        return { fixedModelId: model.kind === 'fixed' ? model.modelConfigId : null };
      },
      execution: createScheduledTaskExecution({
        flow: { start: request => f.flow.nextDetached(request), stop: (runId, conversationId, reason) => f.flow.cancelRun(runId, conversationId, reason) },
        history: { updateConversationSelectedAgent: (id, agent, project) => f.eventStore.updateSelectedAgent(id, agent, project) },
        permissions, activity: createConversationActivityPorts(f.db, { readControlPending: () => [] }),
      }),
      settings: { read: () => ({ max_concurrent_runs: 1 }), write() {} },
      usage: () => null, storage: () => null, publish() {}, notify: async () => {}, logError: (_message, error) => failures.push(error),
    });
    tasks = schedules;
    const created = await schedules.create({
      project_id: projectId, name: 'Custom scheduled review', prompt: 'Review the project notes.',
      agent: `custom:${createdAgent.agent.id}`, model_config_id: modelId, schedule: { kind: 'daily', time: '12:00' },
      missed_policy: 'run_latest', permission_level: 'full_access',
    });
    if (!created.ok) throw new Error(created.message);
    schedules.lifecycle.start();
    await schedules.tick();
    now += 60_000;
    await schedules.tick();
    const run = store.pendingRuns()[0];
    if (!run?.run_id || !run.conversation_id) throw new Error(`Flow did not admit the run: ${String(failures[0])}`);
    const descriptor = await f.runtime.runDescriptors?.load(run.run_id);
    expect(descriptor).toMatchObject({
      agentSpec: { id: `custom:${createdAgent.agent.id}` },
      options: { scheduled_run: { task_id: created.task.id, task_run_id: run.id, planned_at: now } },
      request: {
        promptKey: customAgentPromptKey(createdAgent.agent.id, 1, 'scheduled'),
        model_id: fixedModelId,
        frozenSystemPrompt: expect.stringContaining('USER SCHEDULED SYSTEM PROMPT'),
      },
      executorLocal: { lockRequestedModelId: true },
      commandPermission: { status: 'available', snapshot: { permission_level: 'read_only', source: 'conversation_setting' } },
    });
    expect(descriptor?.request.frozenSystemPrompt).toContain('## Unattended scheduled run');
    expect(descriptor?.request.availableTools).not.toContain('ask');
    expect(descriptor?.request.availableTools).not.toContain('skill_manage');
    expect(descriptor?.request.availableTools).not.toContain('subagent');
    expect((await f.eventStore.getConversationMetadata(run.conversation_id))?.selected_agent_id)
      .toBe(`custom:${createdAgent.agent.id}`);
    expect(store.readRunAt(created.task.id, now)).toMatchObject({ model_config_id: fixedModelId });

    await expect(f.flow.next({
      conversation_id: 'ordinary-scheduled-route',
      project_id: projectId,
      new_events: [{ type: 'user_input', content: 'Cannot use scheduled role.', source: 'user', timestamp: now + 1 }],
      options: {
        promptKey: customAgentPromptKey(createdAgent.agent.id, 1, 'scheduled'),
        model_id: modelId,
        project_metadata: { id: projectId },
      },
    }, () => {})).rejects.toThrow('requires a scheduled run');

    const updatedAgent = customAgents.update({
      id: createdAgent.agent.id,
      expectedVersion: 1,
      definition: { ...createdAgent.agent.definition, systemPrompt: 'UPDATED SYSTEM PROMPT' },
      changedBy: { kind: 'user' },
    });
    expect(updatedAgent.status).toBe('ok');
    expect(customAgents.delete({ id: createdAgent.agent.id }).status).toBe('ok');
    const frozenDefinition = findRegisteredAgentDefinitionByPromptKey(
      customAgentPromptKey(createdAgent.agent.id, 1, 'scheduled'));
    const frozenPrompt = frozenDefinition?.task?.systemPromptBuilder?.(
      AgentInvokeRequestSchema.parse({
        query: 'Continue original run',
        scheduledRun: { task_id: created.task.id, task_run_id: run.id, planned_at: now, started_at: now },
      })) ?? '';
    expect(frozenPrompt).toContain('USER SCHEDULED SYSTEM PROMPT');
    expect(frozenPrompt).not.toContain('UPDATED SYSTEM PROMPT');

    releaseModel?.();
    await vi.waitFor(async () => {
      await schedules.tick();
      expect(store.readRunAt(created.task.id, now)).toMatchObject({ status: 'completed' });
    });
    expect(f.ai.getCalls()[0]).toMatchObject({ modelId: fixedModelId });
    const toolNames = f.ai.getCalls()[0]?.options.tools?.map(tool => tool.name) ?? [];
    expect(toolNames).not.toContain('ask');
    expect(toolNames).not.toContain('skill_manage');
    expect(toolNames).not.toContain('subagent');
    expect(failures).toEqual([]);
  } finally {
    releaseModel?.();
    await tasks?.lifecycle.stop();
    fixture?.close();
    resetAgentRuntimeSingletonsForTest();
    clearPluginRuntimeStateForTests();
    restore();
    rmSync(directory, { recursive: true, force: true });
  }
});

const HANGING_TURNS = [{ toolCalls: [{ id: 'wait', name: 'read_file', argumentsJson: '{}' }] }];

/** 建一个每天 12:00 的任务并走到点；到点后的运行由真实 Flow 执行。`restart` 换一个新的 owner 打开同一个库。 */
async function withScheduledRun(
  input: Pick<Parameters<typeof openScheduledFlowOwner>[0], 'turns' | 'tools'>,
  verify: (scenario: { owner: ScheduledFlowOwner; taskId: string; plannedAt: number;
    restart(previous: ScheduledFlowOwner): Promise<ScheduledFlowOwner> }) => Promise<void>,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-scheduled-flow-outcome-'));
  const dbPath = join(directory, 'workspace.sqlite');
  const restoreModel = installRecoveryModelFixture();
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  let current = await openScheduledFlowOwner({ directory, dbPath, ...input });
  try {
    const owner = current;
    const created = await owner.schedules.create({
      project_id: owner.projectId, name: 'Daily', prompt: 'Run once.',
      agent: 'default', model_config_id: null, schedule: { kind: 'daily', time: '12:00' },
      missed_policy: 'run_latest', permission_level: 'read_only',
    });
    if (!created.ok) throw new Error(created.message);
    owner.schedules.lifecycle.start();
    await owner.schedules.tick();
    owner.advance(60_000);
    const plannedAt = owner.now();
    await owner.schedules.tick();
    await verify({ owner, taskId: created.task.id, plannedAt, async restart(previous) {
      previous.f.close();
      await previous.schedules.lifecycle.stop().catch(() => undefined);
      resetAgentRuntimeSingletonsForTest();
      current = await openScheduledFlowOwner({ directory, dbPath, turns: [], projectId: previous.projectId, initialNow: previous.now() });
      current.schedules.lifecycle.start();
      await current.schedules.tick();
      return current;
    } });
  } finally {
    await current.schedules.lifecycle.stop().catch(() => undefined);
    current.f.close();
    resetAgentRuntimeSingletonsForTest();
    clearPluginRuntimeStateForTests();
    restoreModel();
    rmSync(directory, { recursive: true, force: true });
  }
}

async function readActiveRun(owner: ScheduledFlowOwner) {
  const run = owner.store.pendingRuns()[0];
  if (!run?.conversation_id) throw new Error('Flow did not admit the scheduled run');
  const active = (await owner.f.flow.getActiveForegroundRun(run.conversation_id)).run;
  if (!active?.execution_id) throw new Error('Scheduled run has no active execution');
  return { runId: active.run_id, conversationId: run.conversation_id, executionId: active.execution_id };
}

it('records an unrecoverable model failure as failed and counts it toward the automatic pause', async () => {
  await withScheduledRun({
    turns: () => ({ failure: { kind: 'provider', code: 'http_400_bad_request', retryable: false } }),
  }, async ({ owner, taskId, plannedAt }) => {
    await vi.waitFor(async () => {
      await owner.schedules.tick();
      expect(owner.store.readRunAt(taskId, plannedAt)).toMatchObject({ status: 'failed', reason: 'run_failed' });
    });
    expect(owner.store.read(taskId)?.consecutive_failures).toBe(1);
    expect(owner.notifications).toContainEqual(expect.objectContaining({ kind: 'failed', reason: 'run_failed' }));
  });
});

it.each(['cancel', 'pause'] as const)('keeps a run the user stops with %s as stopped by the user', async action => {
  const entered = barrier();
  await withScheduledRun({ turns: HANGING_TURNS, tools: [hangingRead(entered.release)] }, async ({ owner, taskId, plannedAt }) => {
    await entered.promise;
    const active = await readActiveRun(owner);
    if (action === 'cancel') await owner.f.flow.cancelRun(active.runId, active.conversationId, 'user_cancelled');
    else await owner.f.flow.pauseRun(active.runId, active.conversationId, active.executionId);
    await owner.schedules.tick();
    expect(owner.store.readRunAt(taskId, plannedAt)).toMatchObject({ status: 'interrupted', reason: 'stopped_by_user' });
    expect(owner.store.read(taskId)?.consecutive_failures).toBe(0);
  });
});

it('records the pause made by quitting the app as an app exit and leaves the run resumable', async () => {
  const entered = barrier();
  await withScheduledRun({ turns: HANGING_TURNS, tools: [hangingRead(entered.release)] }, async ({ owner, taskId, plannedAt }) => {
    await entered.promise;
    const active = await readActiveRun(owner);
    owner.schedules.lifecycle.expectAppExitPause();
    await owner.f.flow.pauseRun(active.runId, active.conversationId, active.executionId);
    // 暂停收口会立刻触发一次核对，早于调度器停机。
    await owner.schedules.tick();
    expect(owner.store.readRunAt(taskId, plannedAt)).toMatchObject({ status: 'interrupted', reason: 'app_quit' });
    await owner.schedules.lifecycle.stop();
    expect(owner.f.db.prepare('SELECT status, pause_reason FROM runs WHERE id = ?').get(active.runId))
      .toEqual({ status: 'paused', pause_reason: 'user_pause' });
    expect(owner.store.read(taskId)?.consecutive_failures).toBe(0);
  });
});

it('records a run lost with the process as an app exit after restart', async () => {
  const entered = barrier();
  await withScheduledRun({ turns: HANGING_TURNS, tools: [hangingRead(entered.release)] }, async ({ owner, taskId, plannedAt, restart }) => {
    await entered.promise;
    const { runId } = await readActiveRun(owner);
    const restarted = await restart(owner);
    expect(restarted.f.db.prepare('SELECT status, pause_reason FROM runs WHERE id = ?').get(runId))
      .toEqual({ status: 'paused', pause_reason: APPLICATION_RESTART_PAUSE_REASON });
    expect(restarted.store.readRunAt(taskId, plannedAt)).toMatchObject({ status: 'interrupted', reason: 'app_quit' });
    expect(restarted.store.read(taskId)?.consecutive_failures).toBe(0);
    expect(restarted.notifications.filter(event => event.kind === 'failed')).toEqual([]);
  });
});
