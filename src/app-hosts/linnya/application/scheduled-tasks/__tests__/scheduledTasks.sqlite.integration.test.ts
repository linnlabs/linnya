import { Readable } from 'node:stream';
import { runOwnedCommand } from 'src/domains/commands';
import type { DataEntryRequest } from '@app/schemas';
import Database from 'better-sqlite3';
import { createScheduledDeliveryRecorder } from '../../../adapters/persistence/scheduled-tasks/recordScheduledDelivery';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTaskCreateRequest, ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import { completeScheduledTaskSchema, getScheduledTaskSchemaProviders } from '../../../adapters/persistence/scheduled-tasks/schema-providers';
import { createSqliteScheduledTasks } from '../../../adapters/persistence/scheduled-tasks/sqliteScheduledTasks';
import { SQLiteEventStore } from '../../../adapters/persistence/event-store';
import { getConversationSchemaProviders } from '../../../adapters/persistence/event-store/schema-providers';
import { prepareSchedulesCli } from '../../core-cli/orchestration/prepareSchedulesCli';
import { createScheduledTasks, type ScheduledCommandPort, type ScheduledExecutionFact } from '..';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.parse('2026-11-01T00:00:00Z');
const closers: Array<() => void> = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

function fixture(databasePath = ':memory:', buildTime?: number, command?: Pick<ScheduledCommandPort, 'execute'>,
  logError: (message: string, error: unknown) => void = (message: string, error: unknown) => { throw new Error(`${message}: ${String(error)}`); }) {
  const db = new Database(databasePath);
  closers.push(() => db.close());
  db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE assets(id TEXT PRIMARY KEY); INSERT INTO projects VALUES (\'project\')');
  for (const provider of [...getConversationSchemaProviders(), ...getScheduledTaskSchemaProviders()]) {
    for (const ddl of provider.getSchema()) db.exec(ddl);
  }
  const eventStore = new SQLiteEventStore(db, true);
  const store = createSqliteScheduledTasks(db);
  const notifications: ScheduledTaskNotification[] = [];
  const facts = new Map<string, ScheduledExecutionFact>();
  const customAgentFacts = new Map<string, { fixedModelId: string | null }>();
  const admitted: string[] = [];
  const stopped: string[] = [];
  const publish = vi.fn();
  let wallClock = START;
  let timezone = 'UTC';
  let concurrency = 1;
  let modelAvailable = true;
  function owner(enabled = true, connection = db) {
    return createScheduledTasks({ store: createSqliteScheduledTasks(connection), schedulerEnabled: enabled, buildTime,
      command: command && {
        bind: async (_project, value) => ({ ok: true, command: value }),
        scriptFolder: async () => ({ path: '/inventory', source: 'linnya' }),
        ...command,
      },
      now: () => wallClock, timezone: () => timezone,
      projectExists: id => id === 'project', defaultModel: () => 'model', modelAvailable: () => modelAvailable,
      customAgent: agentId => customAgentFacts.get(agentId) ?? null,
      execution: {
        async start(task, run, _model, prepared) {
          const conversation = `conversation:${run.id}`;
          await eventStore.ensureConversation(conversation, [], 'project');
          prepared(conversation);
          facts.set(run.id, { state: 'running', runId: run.id });
          admitted.push(task.name);
          return run.id;
        },
        async read(runs) { return new Map(runs.map(run => [run.id, facts.get(run.id) ?? { state: 'missing', runId: null }])); },
        async stop(_conversationId, runId) { stopped.push(runId); facts.set(runId, { state: 'interrupted', runId }); },
      },
      settings: { read: () => ({ max_concurrent_runs: concurrency }), write: settings => { concurrency = settings.max_concurrent_runs ?? concurrency; } },
      usage: () => null, storage: () => null, publish, notify: async event => { notifications.push(event); },
      logError,
    });
  }
  const tasks = owner();
  async function create(name: string, overrides: Partial<ScheduledTaskCreateRequest> = {}) {
    const result = await tasks.create({ name, prompt: 'Do the scheduled work', project_id: 'project',
      agent: 'default', model_config_id: null, schedule: { kind: 'hourly', every_hours: 1, minute: 0 },
      missed_policy: 'run_latest', permission_level: 'standard', ...overrides });
    if (!result.ok) throw new Error(result.message);
    return result.task.id;
  }
  function transition(taskId: string, state: ScheduledExecutionFact['state']) {
    const run = store.pendingRuns().find(run => run.task_id === taskId && run.status === 'admitted');
    if (!run) throw new Error('Expected an admitted run');
    facts.set(run.id, { state, runId: run.id });
    return run;
  }
  async function start(current = tasks) { current.lifecycle.start(); await current.tick(); }
  async function at(offset: number, current = tasks) { wallClock = START + offset; await current.tick(); }
  return { db, eventStore, tasks, store, owner, create, transition, start, at, notifications, admitted, stopped, publish,
    setCustomAgent: (id: string, fixedModelId: string | null = null) => { customAgentFacts.set(id, { fixedModelId }); },
    deleteCustomAgent: (id: string) => { customAgentFacts.delete(id); },
    setTimezone: (value: string) => { timezone = value; },
    clearFlow: () => facts.clear(),
    setModelAvailable: (value: boolean) => { modelAvailable = value; } };
}

/** 每次都要用户批准的脚本，批准、拒绝和停止时的结果与正式命令端口一致。 */
const asksForApproval: Pick<ScheduledCommandPort, 'execute'> = {
  async execute({ requestApproval, signal }) {
    const approved = await requestApproval('standard');
    if (signal.aborted) return { kind: 'interrupted' };
    return approved ? { kind: 'exited', exit_code: 0 } : { kind: 'approval_rejected' };
  },
};

async function createCommand(f: ReturnType<typeof fixture>, expression = '*/5 * * * *', permission_level: 'read_only' | 'standard' = 'standard') {
  const result = await f.tasks.create({
    name: '库存', project_id: 'project', schedule: { kind: 'cron', expression },
    missed_policy: 'run_latest', permission_level,
    command: { program: 'node', entry: '库存.mjs', cwd: '/inventory', args: ['华 东'], timeout_seconds: 60 },
  });
  if (!result.ok) throw new Error(result.message);
  return result.task;
}

describe('scheduled programs without a conversation', () => {
  it('preserves independent receipts after interruption and rolls back an unconfirmed submission', async () => {
    const snapshots: string[] = [];
    const f = fixture(':memory:', undefined, {
      async execute({ runId }) {
        const record = createScheduledDeliveryRecorder(f.db, () => {
          expect(f.db.inTransaction).toBe(false);
          const row = f.db.prepare<[string], { status: string }>(`
            SELECT json_extract(deliveries_json, '$[#-1].result.status') AS status
            FROM scheduled_task_runs WHERE id = ? AND status = 'admitted'
          `).get(runId);
          if (row) snapshots.push(row.status);
        });
        const request: DataEntryRequest = { pluginId: 'example', targetId: 't1', ruleId: 'r', batchId: 'b', action: 'commit', rows: [] };
        record(runId, request, () => ({
          status: 'committed', committedAt: START, replayed: false, sourceId: 'stock',
          ruleName: '库存', createdCount: 1, changedCount: 0, unchangedCount: 0,
        }));
        record(runId, { ...request, targetId: 't2' }, () => ({ status: 'rejected', code: 'disabled', message: '暂停' }));
        expect(() => record(runId, { ...request, targetId: 't3' }, () => {
          f.db.exec("INSERT INTO assets VALUES ('rolled-back')");
          throw new Error('receiver stopped');
        })).toThrow('receiver stopped');
        return { kind: 'interrupted' };
      },
    });
    const task = await createCommand(f);
    await f.start();
    await f.at(300_000);
    await f.tasks.tick();
    await f.tasks.lifecycle.stop();
    const [run] = (await f.owner().runs(task.id, 10)).runs;
    expect(run).toMatchObject({
      command_result: { kind: 'interrupted' },
      deliveries: [
        { targetId: 't1', result: { status: 'committed', createdCount: 1 } },
        { targetId: 't2', result: { status: 'rejected', code: 'disabled' } },
        { targetId: 't3', result: { status: 'unconfirmed' } },
      ],
    });
    expect(snapshots).toEqual(['committed', 'rejected', 'unconfirmed']);
    const publish = vi.fn();
    const record = createScheduledDeliveryRecorder(f.db, publish);
    const request: DataEntryRequest = { pluginId: 'example', targetId: 't2', ruleId: 'r', batchId: 'retry', action: 'commit', rows: [] };
    expect(record(run.id, request, () => { throw new Error('already stopped'); })).toMatchObject({ code: 'run_finished' });
    expect(() => record(undefined, request, () => {
      f.db.exec("INSERT INTO assets VALUES ('external')");
      throw new Error('external failed');
    })).toThrow('external failed');
    expect(f.db.prepare('SELECT * FROM assets').all()).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
  });

  it('runs at five minute intervals without a model, preserves the command across restarts and never marks it unread', async () => {
    const execute = vi.fn<ScheduledCommandPort['execute']>(async () => ({ kind: 'exited', exit_code: 0 }));
    const f = fixture(':memory:', undefined, { execute });
    f.setModelAvailable(false);
    const task = await createCommand(f);
    expect(task.model_unavailable).toBe(false);
    expect(f.tasks.preview(task.schedule)).toMatchObject({ ok: false, code: 'too_frequent' });
    expect(f.tasks.preview({ kind: 'cron', expression: '*/4 * * * *' }, undefined, 'command')).toMatchObject({ ok: false, code: 'too_frequent' });
    expect(f.tasks.preview({ kind: 'cron', expression: '*/7 * * * *' }, undefined, 'command')).toMatchObject({ ok: false, code: 'too_frequent' });
    expect(await f.tasks.update({ task_id: task.id, expected_revision: 0, prompt: 'mix' })).toMatchObject({ ok: false, code: 'invalid_execution' });
    await f.start();
    await f.at(300_000);
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    await f.tasks.lifecycle.stop();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ taskId: task.id, projectId: 'project', command: task.command }));
    expect(f.admitted).toEqual([]);
    const restarted = f.owner();
    expect(await restarted.show(task.id, 'project')).toMatchObject({ task: { command: task.command, unread_count: 0, run_count: 2 } });
    const { runs } = await restarted.runs(task.id, 10);
    expect(runs.map(run => run.trigger)).toEqual(['manual', 'schedule']);
    for (const run of runs) expect(run).toMatchObject({ command_result: { kind: 'exited', exit_code: 0 },
      conversation_id: null, model_config_id: null, unread: false, status: 'completed' });
  });
  it.each([
    { cancel: false, failure: 'none' }, { cancel: false, failure: 'tree' }, { cancel: true, failure: 'tree' },
    { cancel: false, failure: 'release' }, { cancel: true, failure: 'release' },
  ])('records process cleanup independently of cancellation: %o', async ({ failure, cancel }) => {
    const log = vi.fn();
    const ok = { status: 'succeeded' } as const;
    const failed = { status: 'failed', error: new Error('platform cleanup failed') } as const;
    const tree = failure === 'tree' ? failed : ok;
    const release = vi.fn(async () => failure === 'release' ? failed : ok);
    const f = fixture(':memory:', undefined, { execute: ({ signal }) => runOwnedCommand({
      spec: { argv: [], cwd: '/', executablePath: 'fixture', environment: {} },
      timeoutMs: 5000, signal,
      launch: async () => ({
        stdout: Readable.from([]), stderr: Readable.from([]),
        rootExit: cancel ? new Promise(resolve => {
          const stopped = () => resolve({ exitCode: null, signal: 'SIGTERM' });
          if (signal.aborted) stopped();
          else signal.addEventListener('abort', stopped, { once: true });
        }) : Promise.resolve({ exitCode: 0, signal: null }),
        rootClose: Promise.resolve(), treeEmpty: Promise.resolve(tree),
        stopAndWaitForTreeEmpty: async () => tree, release,
      }),
    }) }, log);
    const task = await createCommand(f);
    await f.start();
    await f.tasks.runNow(task.id);
    if (cancel) {
      const [run] = f.store.pendingRuns();
      await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'stop' });
    }
    await vi.waitFor(async () => {
      await f.tasks.tick();
      expect(f.store.pendingRuns()).toHaveLength(0);
    });
    const [run] = f.store.readRuns(task.id, 1);
    expect(run.status).toBe(failure === 'none' ? 'completed' : 'failed');
    expect(run.command_result).toMatchObject(failure === 'none' ? { kind: 'exited', exit_code: 0 } : {
      kind: 'cleanup_failed', tree_empty: failure !== 'tree', resources_released: failure !== 'release',
      ...(cancel ? { stop_cause: 'interrupted' } : { exit_code: 0 }),
    });
    expect(f.store.read(task.id)?.enabled).toBe(failure !== 'tree');
    expect(release).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledTimes(failure === 'none' ? 0 : 1);
    await f.tasks.lifecycle.stop();
  });

  it.each([true, false])('still releases the owner when the native exit observer fails (tree empty: %s)', async treeEmpty => {
    const failure = new Error('native observer exited');
    const tree = treeEmpty ? { status: 'succeeded' } as const : { status: 'failed', error: failure } as const;
    const release = vi.fn(async () => tree);
    const log = vi.fn();
    const f = fixture(':memory:', undefined, { execute: ({ signal }) => runOwnedCommand({
      spec: { argv: [], cwd: '/', executablePath: 'fixture', environment: {} }, timeoutMs: 5000, signal,
      launch: async () => {
        const stdout = Readable.from([]);
        const rootExit = Promise.resolve().then(() => { stdout.destroy(failure); throw failure; });
        return { stdout, stderr: Readable.from([]), rootExit, rootClose: rootExit,
          treeEmpty: Promise.resolve(tree), stopAndWaitForTreeEmpty: async () => tree, release };
      },
    }) }, log);
    const task = await createCommand(f);
    await f.start();
    await f.tasks.runNow(task.id);
    await vi.waitFor(async () => {
      await f.tasks.tick();
      expect(f.store.pendingRuns()).toHaveLength(0);
    });
    expect(f.store.readRuns(task.id, 1)[0].command_result).toMatchObject(treeEmpty
      ? { kind: 'observation_failed' }
      : { kind: 'cleanup_failed', started: true, tree_empty: false, resources_released: false });
    expect(f.store.read(task.id)?.enabled).toBe(treeEmpty);
    expect(release).toHaveBeenCalledOnce();
    await f.tasks.lifecycle.stop();
  });

  it.each(['quit', 'project', 'task'])('skips overlap and waits for process shutdown on %s', async mode => {
    const stopped: string[] = [];
    const f = fixture(':memory:', undefined, { execute: ({ signal, runId }) => new Promise(resolve => {
      signal.addEventListener('abort', () => { stopped.push(runId); resolve({ kind: 'interrupted' }); });
    }) });
    const task = await createCommand(f, '0 * * * *');
    await f.start();
    await f.tasks.runNow(task.id);
    const [run] = f.store.pendingRuns();
    await f.at(HOUR);
    expect(await f.tasks.lifecycle.activeCount()).toBe(1);
    expect(f.store.readRuns(task.id, 1)[0]).toMatchObject({ status: 'skipped', reason: 'previous_still_running' });
    if (mode === 'project') await f.tasks.withProjectDeletion('project', async stop => { await stop(); expect(stopped).toEqual([run.id]); });
    if (mode === 'task') expect(await f.tasks.delete({ task_id: task.id, stop_running: true })).toEqual({ ok: true, stopped_runs: 1 });
    await f.tasks.lifecycle.stop();
    expect(stopped).toEqual([run.id]);
    expect(f.stopped).toEqual([]);
    if (mode === 'quit') expect(f.store.readRuns(task.id, 2)[1]).toMatchObject({
      status: 'interrupted', reason: 'app_quit', command_result: { kind: 'interrupted' } });
  });
  it('reserves no slot during approval, resumes only after capacity is free and never reuses an approval', async () => {
    const launched: string[] = [];
    const f = fixture(':memory:', undefined, { execute: async ({ runId, requestApproval }) => {
      if (!await requestApproval('standard')) return { kind: 'approval_rejected' };
      launched.push(runId);
      return { kind: 'exited', exit_code: 0 };
    } });
    const task = await createCommand(f);
    const other = await f.create('Agent');
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = (await f.tasks.runs(task.id, 1)).runs;
    expect(run).toMatchObject({ status: 'awaiting_approval', pending_command: task.command });
    await f.tasks.runNow(other);
    expect(f.admitted).toEqual(['Agent']);
    const decision = { task_id: task.id, run_id: run.id, action: 'allow_once' } as const;
    expect(await f.tasks.controlCommand({ ...decision, task_id: other })).toBe(false);
    expect(await f.tasks.controlCommand(decision)).toBe(true);
    expect(launched).toEqual([]);
    f.transition(other, 'completed');
    await f.tasks.tick();
    await f.tasks.tick();
    expect(launched).toEqual([run.id]);
    await f.at(300_000);
    expect(await f.tasks.controlCommand(decision)).toBe(false);
    const [later] = (await f.tasks.runs(task.id, 1)).runs;
    expect(later.status).toBe('awaiting_approval');
    expect(await f.tasks.controlCommand({ ...decision, run_id: later.id, action: 'stop' })).toBe(true);
    expect(f.store.readRuns(task.id, 1)[0]).toMatchObject({ status: 'interrupted', reason: 'stopped_by_user' });
    expect(f.store.read(task.id)?.consecutive_failures).toBe(0);
    await f.tasks.lifecycle.stop();
  });

  it('drops a pending approval when a task is deleted even if running processes may finish', async () => {
    const f = fixture(':memory:', undefined, { execute: async ({ requestApproval }) => {
      await requestApproval('standard');
      return { kind: 'interrupted' };
    } });
    const task = await createCommand(f);
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = f.store.pendingRuns();
    expect(run.approval_pending).toBe(1);
    await f.tasks.delete({ task_id: task.id, stop_running: false });
    expect(f.store.pendingRuns()).toEqual([]);
    expect(await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'allow_once' })).toBe(false);
    await f.tasks.lifecycle.stop();
  });

  it('tells the user once that a command waits for approval, and again when a restart drops that request', async () => {
    const f = fixture(':memory:', undefined, asksForApproval);
    const task = await createCommand(f);
    await f.start();
    for (let i = 1; i <= 3; i++) await f.at(i * 300_000);
    expect(f.store.readRuns(task.id, 3)).toMatchObject([
      { status: 'skipped', reason: 'previous_awaiting_approval' }, { status: 'skipped', reason: 'previous_awaiting_approval' },
      { status: 'admitted', approval_pending: 1 },
    ]);
    const request = { kind: 'awaiting_approval', task_id: task.id, task_name: '库存', conversation_id: null };
    expect(f.notifications).toEqual([request]);
    // 新进程里没有原来的审批请求，只能告诉用户它已经失效。
    const restarted = f.owner();
    await f.start(restarted);
    await restarted.tick();
    expect(f.notifications).toEqual([request, { ...request, interrupted: true }]);
    await restarted.lifecycle.stop();
    await f.tasks.lifecycle.stop();
  });

  it('keeps a paused task switched off while a manual run is queued, running and waiting for approval', async () => {
    let askForApproval = () => {};
    const f = fixture(':memory:', undefined, { execute: async ({ requestApproval }) => {
      await new Promise<void>(resolve => { askForApproval = resolve; });
      return await requestApproval('standard') ? { kind: 'exited', exit_code: 0 } : { kind: 'approval_rejected' };
    } });
    const task = await createCommand(f);
    const other = await f.create('Agent');
    await f.start();
    await f.tasks.setEnabled(task.id, false);
    await f.tasks.runNow(other);
    await f.tasks.runNow(task.id);
    const read = async (id: string) => {
      const result = await f.tasks.show(id, 'project');
      if (!result.ok) throw new Error(result.message);
      return { state: result.task.state, enabled: result.task.enabled };
    };
    expect(await read(task.id)).toEqual({ state: 'queued', enabled: false });
    // 运行状态相同，开着的任务仍是开着。
    expect(await read(other)).toEqual({ state: 'running', enabled: true });
    f.transition(other, 'completed');
    await f.tasks.tick();
    expect(await read(task.id)).toEqual({ state: 'running', enabled: false });
    askForApproval();
    await vi.waitFor(async () => expect(await read(task.id)).toEqual({ state: 'awaiting_approval', enabled: false }));
    const [run] = f.store.pendingRuns();
    await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'allow_once' });
    await vi.waitFor(async () => expect(await read(task.id)).toEqual({ state: 'paused', enabled: false }));
    await f.tasks.lifecycle.stop();
  });

  it('lets the command line tell a paused task that is running from an enabled one', async () => {
    const f = fixture(':memory:', undefined, { execute: ({ signal }) => new Promise(resolve => {
      signal.addEventListener('abort', () => resolve({ kind: 'interrupted' }));
    }) });
    const command = await createCommand(f);
    const agent = await f.create('Agent');
    await f.start();
    await f.tasks.setSettings({ max_concurrent_runs: 2 });
    for (const id of [command.id, agent]) {
      await f.tasks.setEnabled(id, false);
      await f.tasks.runNow(id);
    }
    const cli = prepareSchedulesCli({ db: f.db, argv: ['list'], environment: 'agent_shell', readTasks: () => f.tasks });
    if (cli.status !== 'ready') throw new Error('Expected a read plan');
    const { stdout } = await cli.plan.execute({ projectId: 'project', hostContext: {}, signal: new AbortController().signal });
    const listed: { tasks: unknown[] } = JSON.parse(stdout);
    expect(listed.tasks).toHaveLength(2);
    for (const id of [command.id, agent]) {
      expect(listed.tasks).toContainEqual(expect.objectContaining({ id, state: 'running', enabled: false }));
    }
    await f.tasks.lifecycle.stop();
  });

  it('counts only the time the script ran, not the wait for an approval and a free slot', async () => {
    let finishScript = () => {};
    const f = fixture(':memory:', undefined, { execute: async ({ requestApproval }) => {
      if (!await requestApproval('standard')) return { kind: 'approval_rejected' };
      await new Promise<void>(resolve => { finishScript = resolve; });
      return { kind: 'exited', exit_code: 0 };
    } });
    const task = await createCommand(f, '0 * * * *');
    const other = await f.create('Agent', { schedule: { kind: 'daily', time: '10:00' } });
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const latest = async () => (await f.tasks.runs(task.id, 1)).runs[0];
    const waiting = await latest();
    expect(waiting).toMatchObject({ status: 'awaiting_approval', started_at: null, ended_at: null });
    await f.tasks.runNow(other);
    await f.at(20_000);
    await f.tasks.controlCommand({ task_id: task.id, run_id: waiting.id, action: 'allow_once' });
    // 名额还被占着，批准了也没有启动。
    expect(await latest()).toMatchObject({ status: 'awaiting_approval', started_at: null });
    f.transition(other, 'completed');
    await f.at(30_000);
    expect(await latest()).toMatchObject({ status: 'running', started_at: START + 30_000 });
    await f.at(30_400);
    finishScript();
    await vi.waitFor(async () => expect((await latest()).status).toBe('completed'));
    expect(await latest()).toMatchObject({ started_at: START + 30_000, ended_at: START + 30_400 });
    await f.tasks.lifecycle.stop();
  });

  it.each(['reject', 'stop'] as const)('records no running time when the user answers the approval with %s', async action => {
    const f = fixture(':memory:', undefined, asksForApproval);
    const task = await createCommand(f, '0 * * * *', 'read_only');
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = f.store.pendingRuns();
    await f.at(20_000);
    await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action });
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    const [settled] = (await f.tasks.runs(task.id, 1)).runs;
    expect(settled).toMatchObject({ started_at: null, ended_at: START + 20_000, permission_level: 'read_only',
      command_result: { kind: action === 'reject' ? 'approval_rejected' : 'interrupted' } });
    expect(settled).not.toHaveProperty('permission_raised_from');
    await f.tasks.lifecycle.stop();
  });

  it('records the level an approved run really used and what it was raised from, leaving the task and later runs alone', async () => {
    const f = fixture(':memory:', undefined, asksForApproval);
    const task = await createCommand(f, '0 * * * *', 'read_only');
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = f.store.pendingRuns();
    expect((await f.tasks.runs(task.id, 1)).runs[0]).toMatchObject({ status: 'awaiting_approval', permission_level: 'read_only' });
    await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'allow_once' });
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    await f.at(HOUR);
    // 下一次仍从只读开始，重新等批准。换一个进程读，确认写进了资料库。
    const { runs } = await f.owner().runs(task.id, 2);
    expect(runs).toMatchObject([
      { status: 'running', permission_level: 'read_only' },
      { status: 'completed', permission_level: 'standard', permission_raised_from: 'read_only' },
    ]);
    expect(runs[0]).not.toHaveProperty('permission_raised_from');
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ task: { permission_level: 'read_only' } });
    await f.tasks.lifecycle.stop();
  });

  it('opens a library from before raised permissions were recorded with its history intact', async () => {
    const f = fixture(':memory:', undefined, { execute: async () => ({ kind: 'exited', exit_code: 0 }) });
    const task = await createCommand(f);
    await f.start();
    await f.tasks.runNow(task.id);
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    const before = await f.tasks.runs(task.id, 1);
    f.db.exec('ALTER TABLE scheduled_task_runs DROP COLUMN permission_raised_from');
    completeScheduledTaskSchema(f.db);
    expect(await f.owner().runs(task.id, 1)).toEqual(before);
    await f.tasks.runNow(task.id);
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    expect((await f.tasks.runs(task.id, 1)).runs[0]).toMatchObject({ status: 'completed', permission_level: 'standard' });
    await f.tasks.lifecycle.stop();
  });

  it('opens a library from before outside callers could set up tasks, with every task still on', async () => {
    const f = fixture(':memory:', undefined, { execute: async () => ({ kind: 'exited', exit_code: 0 }) });
    const task = await createCommand(f);
    f.db.exec('ALTER TABLE scheduled_tasks DROP COLUMN awaiting_user_enable');
    completeScheduledTaskSchema(f.db);
    // 再打开一次不会重复加列。
    completeScheduledTaskSchema(f.db);
    const upgraded = f.owner();
    expect(await upgraded.show(task.id, 'project')).toMatchObject({ task: { state: 'scheduled', enabled: true } });
    expect(await upgraded.setEnabled(task.id, false)).toMatchObject({ task: { state: 'paused' } });
  });

  it('keeps an approval for the command the user read when an outside caller changes the task meanwhile', async () => {
    const launched: string[][] = [];
    const f = fixture(':memory:', undefined, { async execute({ command, requestApproval }) {
      if (!await requestApproval('standard')) return { kind: 'approval_rejected' };
      launched.push(command.args);
      return { kind: 'exited', exit_code: 0 };
    } });
    const task = await createCommand(f);
    if (!task.command) throw new Error('Expected a command task');
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = f.store.pendingRuns();
    const outside = { conversationId: 'conversation', rootRunId: 'root', permission: 'standard', external: true } as const;
    const { ok, ...changed } = await f.tasks.update({ task_id: task.id, expected_revision: task.revision, command: { ...task.command, args: ['华 北'] } }, outside);
    expect({ ok, ...changed }).toMatchObject({ ok: true, task: { enabled: false, state: 'awaiting_approval' } });
    // 等批准的这一次仍是用户看到的内容；改后的内容要等他启用。
    expect((await f.tasks.runs(task.id, 1)).runs[0].pending_command?.args).toEqual(['华 东']);
    await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'allow_once' });
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    expect(launched).toEqual([['华 东']]);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ task: { enabled: false, state: 'awaiting_enable' } });
    await f.tasks.lifecycle.stop();
  });

  it('does not call a run raised when the task already had the approved level', async () => {
    const f = fixture(':memory:', undefined, asksForApproval);
    const task = await createCommand(f);
    await f.start();
    await f.tasks.runNow(task.id);
    await f.tasks.tick();
    const [run] = f.store.pendingRuns();
    await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'allow_once' });
    await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    const [settled] = (await f.tasks.runs(task.id, 1)).runs;
    expect(settled).toMatchObject({ status: 'completed', permission_level: 'standard' });
    expect(settled).not.toHaveProperty('permission_raised_from');
    await f.tasks.lifecycle.stop();
  });

  it('stays quiet about a run the user rejected, but still counts it and pauses after three', async () => {
    const f = fixture(':memory:', undefined, asksForApproval);
    const task = await createCommand(f, '0 * * * *', 'read_only');
    await f.start();
    for (let i = 1; i <= 3; i++) {
      await f.at(i * HOUR);
      await f.tasks.tick();
      const [run] = f.store.pendingRuns();
      await f.tasks.controlCommand({ task_id: task.id, run_id: run.id, action: 'reject' });
      await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
    }
    const waiting = { kind: 'awaiting_approval', task_id: task.id, task_name: '库存', conversation_id: null };
    expect(f.notifications).toEqual([
      waiting, waiting, waiting, { kind: 'auto_paused', task_id: task.id, task_name: '库存', cause: 'failures' },
    ]);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ task: { state: 'paused_after_failures', consecutive_failures: 3,
      last_run: { status: 'failed', reason: 'run_failed', command_result: { kind: 'approval_rejected' } } } });
    await f.tasks.lifecycle.stop();
  });

  it('names the cause when it reports a failure, including a denial by policy that nobody was asked about', async () => {
    const causes = [
      { kind: 'exited', exit_code: 3, stderr: '缺少热度' }, { kind: 'timed_out' }, { kind: 'entry_unavailable' }, { kind: 'permission_denied' },
    ] as const;
    for (const cause of causes) {
      const f = fixture(':memory:', undefined, { execute: async () => cause });
      const task = await createCommand(f);
      await f.start();
      await f.tasks.runNow(task.id);
      await vi.waitFor(() => expect(f.store.pendingRuns()).toEqual([]));
      expect(f.notifications).toEqual([{ kind: 'failed', task_id: task.id, task_name: '库存', conversation_id: null,
        reason: 'run_failed', command_result: cause }]);
      await f.tasks.lifecycle.stop();
    }
  });

  it('treats a script that crashed on its own as a failure: notifies, keeps the cause and pauses after three', async () => {
    const f = fixture(':memory:', undefined, {
      execute: async () => ({ kind: 'killed_by_signal', signal: 'SIGKILL', stderr: '内存不足' }),
    });
    const task = await createCommand(f);
    await f.start();
    for (let i = 1; i <= 4; i++) await f.at(i * 300_000);
    await f.tasks.tick();
    const failed = { kind: 'failed', task_id: task.id, task_name: '库存', conversation_id: null, reason: 'run_failed',
      command_result: { kind: 'killed_by_signal', signal: 'SIGKILL', stderr: '内存不足' } };
    expect(f.notifications).toEqual([
      failed, failed, failed, { kind: 'auto_paused', task_id: task.id, task_name: '库存', cause: 'failures' },
    ]);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ task: { state: 'paused_after_failures', run_count: 3,
      last_run: { status: 'failed', reason: 'run_failed',
        command_result: { kind: 'killed_by_signal', signal: 'SIGKILL', stderr: '内存不足' } } } });
    await f.tasks.lifecycle.stop();
  });

  it('pauses after three failed launches and reports the specific cause', async () => {
    const f = fixture(':memory:', undefined, { execute: async () => ({ kind: 'entry_unavailable' }) });
    const task = await createCommand(f, '0 * * * *');
    await f.start();
    for (let i = 1; i <= 3; i++) await f.at(i * HOUR);
    await f.tasks.tick();
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ task: { state: 'paused_after_failures',
      last_run: { status: 'failed', command_result: { kind: 'entry_unavailable' } } } });
    await f.tasks.lifecycle.stop();
  });
});

// 每个用例都开真实 SQLite 并推进假定时器；本机 0.4–1.2 秒，GitHub macOS runner 慢约 4 倍，会越过 5 秒默认超时。
describe('scheduled tasks with a wall clock and real SQLite', () => {
  it('runs on a minute boundary; restart, clock rollback and the two-minute tolerance preserve the planned identity', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const f = fixture();
    try {
      const id = await f.create('hourly', { missed_policy: 'skip' });
      await f.at(HOUR - 1_000);
      await f.start();
      await vi.advanceTimersByTimeAsync(999);
      expect(f.admitted).toEqual([]);
      const advance = f.at(HOUR + 119_000);
      await vi.advanceTimersByTimeAsync(1);
      await advance;
      expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_at: START + HOUR, trigger: 'schedule' }]);
      await f.tasks.lifecycle.stop();
      expect(f.store.readRuns(id, 5)).toMatchObject([{ status: 'interrupted', reason: 'app_quit' }]);
      const restarted = f.owner();
      await f.at(HOUR - 1, restarted);
      await f.start(restarted);
      await f.at(HOUR + 119_000, restarted);
      expect(f.admitted).toEqual(['hourly']);
      await restarted.lifecycle.stop();
    } finally { vi.useRealTimers(); }
  });

  it('catches up one occurrence per task, groups missed rows and combines the wake notification', async () => {
    const f = fixture();
    const a = await f.create('A');
    const b = await f.create('B');
    await f.start();
    await f.at(8 * DAY + HOUR + 121_000);
    for (const id of [a, b]) {
      const runs = f.store.readRuns(id, 5);
      expect(runs).toMatchObject([{ planned_at: START + 8 * DAY + HOUR, trigger: 'catch_up' },
        { status: 'skipped', skipped_count: 192 }]);
    }
    expect(f.notifications).toContainEqual({ kind: 'catch_up', task_count: 2 });
    expect(f.admitted).toHaveLength(1);
    await f.tasks.lifecycle.stop();
  });

  it('rebases eastbound travel without backfilling skipped wall times and immediately publishes the next run', async () => {
    const f = fixture();
    f.setTimezone('Europe/London');
    const id = await f.create('east', { schedule: { kind: 'daily', time: '09:00' } });
    await f.start();
    await f.at(2 * HOUR);
    expect((await f.tasks.list()).tasks[0].next_run_at).toBe(START + 9 * HOUR);
    f.publish.mockClear();
    f.setTimezone('Asia/Shanghai');
    await f.tasks.tick();
    expect(f.publish).toHaveBeenCalledOnce();
    expect(f.store.readRuns(id, 5)).toEqual([]);
    expect((await f.tasks.list()).tasks[0].next_run_at).toBe(START + DAY + HOUR);
    await f.at(DAY + HOUR);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_local: '2026-11-02T09:00', time_zone: 'Asia/Shanghai' }]);
    await f.tasks.lifecycle.stop();
  });

  it('keeps a westbound traveller’s local minute consumed after a restart', async () => {
    const f = fixture();
    f.setTimezone('Asia/Shanghai');
    const id = await f.create('west', { schedule: { kind: 'daily', time: '09:00' } });
    await f.start();
    await f.at(HOUR);
    f.transition(id, 'completed');
    await f.at(HOUR + 60_000);
    await f.tasks.lifecycle.stop();
    f.setTimezone('Europe/London');
    const restarted = f.owner();
    await f.start(restarted);
    expect((await restarted.list()).tasks[0].next_run_at).toBe(START + DAY + 9 * HOUR);
    await f.at(9 * HOUR, restarted);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_local: '2026-11-01T09:00', time_zone: 'Asia/Shanghai' }]);
    await f.at(DAY + 9 * HOUR, restarted);
    expect(f.admitted).toEqual(['west', 'west']);
    await restarted.lifecycle.stop();
  });

  it.each([['Asia/Kolkata', 45], ['Asia/Kathmandu', 30]] as const)('interprets hourly minute 15 in %s', async (timezone, utcMinute) => {
    const f = fixture();
    f.setTimezone(timezone);
    const id = await f.create('quarter-hour', { schedule: { kind: 'hourly', every_hours: 1, minute: 15 } });
    await f.start();
    const planned = utcMinute * 60_000;
    expect((await f.tasks.list()).tasks[0].next_run_at).toBe(START + planned);
    await f.at(planned);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_at: START + planned, planned_local: '2026-11-01T06:15', time_zone: timezone }]);
    await f.tasks.lifecycle.stop();
  });

  it('rebases a one-hour rollback without producing skipped rows or disturbing future run records', async () => {
    const f = fixture();
    const id = await f.create('rollback');
    await f.start();
    await f.at(HOUR);
    f.transition(id, 'completed');
    await f.at(HOUR + 60_000);
    const before = f.store.readRuns(id, 10);
    await f.at(60_000);
    // 记录原样保留；只有未读计时的起点晚于现在，压回现在（14 天未看从现在算）。
    expect(f.store.readRuns(id, 10)).toEqual(before.map(run => ({ ...run, unread_since_at: START + 60_000 })));
    expect((await f.tasks.list()).tasks[0].next_run_at).toBe(START + 2 * HOUR);
    await f.at(HOUR);
    expect(f.store.readRuns(id, 10)).toEqual(before.map(run => ({ ...run, unread_since_at: START + 60_000 })));
    await f.at(2 * HOUR);
    expect(f.admitted).toEqual(['rollback', 'rollback']);
    await f.tasks.lifecycle.stop();
  });

  it('allows manual work in 1997 and starts its unread timer only on recovery', async () => {
    const f = fixture(':memory:', START - DAY);
    const id = await f.create('invalid-clock');
    await f.start();
    const badClock = Date.parse('1997-01-01T01:00Z');
    await f.at(badClock - START);
    expect(await f.tasks.list()).toMatchObject({ clock_anomaly: { now: badClock, expected_after: START - DAY },
      tasks: [{ state: 'scheduled', next_run_at: null }] });
    expect(f.store.readRuns(id, 10)).toEqual([]);
    expect(f.tasks.preview({ kind: 'once', date: '1996-12-31', time: '09:00' })).toMatchObject({ ok: true });
    f.setModelAvailable(false);
    for (let i = 0; i < 3; i++) await f.tasks.runNow(id);
    expect(f.store.read(id)).toMatchObject({ enabled: true, consecutive_failures: 0 });
    expect(f.store.readRuns(id, 5).map(run => run.status)).toEqual(['interrupted', 'interrupted', 'interrupted']);
    f.setModelAvailable(true);
    expect((await f.tasks.runNow(id)).ok).toBe(true);
    f.transition(id, 'completed');
    await f.at(badClock - START + 15 * DAY);
    expect(f.store.read(id)).toMatchObject({ enabled: true });
    await f.at(3 * HOUR + 5 * 60_000);
    expect((await f.tasks.list()).clock_anomaly).toBeUndefined();
    expect(f.store.read(id)).toMatchObject({ enabled: true, consecutive_failures: 0 });
    expect(f.store.readRuns(id, 10).slice(0, 2)).toMatchObject([
      { trigger: 'catch_up', planned_at: START + 3 * HOUR }, { status: 'skipped', skipped_count: 2 },
    ]);
    expect(f.store.firstUnreadAt(id)).toBe(START + 3 * HOUR + 5 * 60_000);
    expect(f.notifications.filter(event => event.kind === 'auto_paused')).toEqual([]);
    await f.tasks.lifecycle.stop();
  });

  it('uses database evidence without a build timestamp and catches up a two-year forward jump once', async () => {
    const f = fixture();
    const id = await f.create('year-jump', { schedule: { kind: 'daily', time: '09:00' } });
    await f.start();
    await f.at(-2 * DAY);
    expect((await f.tasks.list()).clock_anomaly).toEqual({ now: START - 2 * DAY, expected_after: START - DAY });
    await f.at(731 * DAY + 10 * HOUR);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ trigger: 'catch_up', planned_at: START + 731 * DAY + 9 * HOUR },
      { status: 'skipped', skipped_count: 731 }]);
    expect(f.admitted).toEqual(['year-jump']);
    await f.tasks.lifecycle.stop();
  });

  it('recovers from a clock that ran years ahead instead of treating the corrected time as an anomaly', async () => {
    const f = fixture(':memory:', START - DAY);
    const id = await f.create('ahead-and-back', { schedule: { kind: 'daily', time: '09:00' } });
    await f.start();
    // 误把时钟调到两年后：库里留下两年后的检查、完成与查看时刻。
    const ahead = 731 * DAY + 10 * HOUR;
    await f.at(ahead);
    f.transition(id, 'completed');
    await f.at(ahead + 60_000);
    expect(f.store.firstUnreadAt(id)).toBe(START + ahead + 60_000);

    // 改回正确时间：不是异常，按回拨重定基准，第二天 9 点照常运行。
    await f.at(DAY + 8 * HOUR);
    expect((await f.tasks.list()).clock_anomaly).toBeUndefined();
    expect((await f.tasks.list()).tasks[0].next_run_at).toBe(START + DAY + 9 * HOUR);
    await f.at(DAY + 9 * HOUR);
    expect(f.admitted).toEqual(['ahead-and-back', 'ahead-and-back']);

    // 未来的未读起点按现在算：14 天没看仍会自动暂停，而不是等到两年后。
    expect(f.store.firstUnreadAt(id)).toBe(START + DAY + 8 * HOUR);
    f.transition(id, 'completed');
    await f.at(DAY + 8 * HOUR + 14 * DAY + 60_000);
    expect(f.store.read(id)).toMatchObject({ enabled: false, paused_reason: 'unviewed' });
    await f.tasks.lifecycle.stop();
  });

  it('admits the slot that became due during a check delayed by more than two minutes', async () => {
    const f = fixture();
    const id = await f.create('delayed');
    await f.at(HOUR - 60_000);
    await f.start();
    await f.at(HOUR + 3 * 60_000);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ trigger: 'catch_up', planned_at: START + HOUR, status: 'admitted' }]);
    await f.tasks.lifecycle.stop();
  });

  it.each([
    ['spring', '02:30', '2026-03-08T06:59Z', '2026-03-08T07:00Z', '2026-03-08T08:00Z'],
    ['fall', '01:30', '2026-11-01T05:29Z', '2026-11-01T05:30Z', '2026-11-01T06:30Z'],
  ])('admits exactly one New York %s DST occurrence', async (_season, time, before, due, after) => {
    const f = fixture();
    f.setTimezone('America/New_York');
    await f.at(Date.parse(before) - START);
    const id = await f.create('dst', { schedule: { kind: 'daily', time } });
    await f.start();
    await f.at(Date.parse(due) - START);
    f.transition(id, 'completed');
    await f.at(Date.parse(after) - START);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_at: Date.parse(due), status: 'completed' }]);
    await f.tasks.lifecycle.stop();
  });

  it('coalesces both sides of the repeated fall hour after sleep without suppressing admission', async () => {
    const f = fixture();
    f.setTimezone('America/New_York');
    await f.at(Date.parse('2026-11-01T05:29Z') - START);
    const id = await f.create('dst-hourly', { schedule: { kind: 'hourly', every_hours: 1, minute: 30 } });
    await f.start();
    await f.at(Date.parse('2026-11-01T06:32Z') - START);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_at: Date.parse('2026-11-01T05:30Z'),
      planned_local: '2026-11-01T01:30', status: 'admitted' }]);
    await f.tasks.lifecycle.stop();
  });

  it('reconciles abandoned running and approval rows at startup and replans the durable queue', async () => {
    const f = fixture();
    const waiting = await f.create('approval', { schedule: { kind: 'daily', time: '10:00' } });
    const busy = await f.create('busy', { schedule: { kind: 'daily', time: '10:00' } });
    const queued = await f.create('queued', { schedule: { kind: 'daily', time: '01:00' } });
    await f.start();
    await f.tasks.runNow(waiting);
    f.transition(waiting, 'awaiting_approval');
    await f.tasks.runNow(busy);
    await f.at(HOUR);
    expect(f.store.readRuns(queued, 5)).toMatchObject([{ status: 'queued' }]);
    f.clearFlow();
    const restarted = f.owner();
    await f.at(HOUR + 3 * 60_000, restarted);
    await f.start(restarted);
    expect(f.store.readRuns(busy, 5)).toMatchObject([{ status: 'interrupted', reason: 'app_quit' }]);
    expect(f.store.readRuns(waiting, 5)).toMatchObject([{ status: 'interrupted', reason: 'app_quit' }]);
    expect(f.store.read(busy)?.consecutive_failures).toBe(0);
    expect(f.store.read(waiting)?.consecutive_failures).toBe(0);
    expect(f.store.readRuns(queued, 5)).toMatchObject([{ status: 'admitted', trigger: 'catch_up' }]);
    await restarted.tick();
    expect(f.notifications.filter(event => event.kind === 'awaiting_approval' && event.interrupted)).toHaveLength(1);
    await restarted.lifecycle.stop();
    await f.tasks.lifecycle.stop();
  });

  it('allows only one scheduler with a separate SQLite connection to start the shared occurrence', async () => {
    const directory = mkdtempSync(path.join(process.cwd(), '.scheduled-tasks-'));
    const databasePath = path.join(directory, 'workspace.sqlite');
    const f = fixture(databasePath);
    const secondConnection = new Database(databasePath);
    closers.push(() => secondConnection.close(), () => rmSync(directory, { recursive: true }));
    const second = f.owner(true, secondConnection);
    const id = await f.create('shared', { schedule: { kind: 'daily', time: '01:00' } });
    await Promise.all([f.start(), f.start(second)]);
    await Promise.all([f.at(HOUR), f.at(HOUR, second)]);
    expect(f.admitted).toEqual(['shared']);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ status: 'admitted', planned_at: START + HOUR }]);
    await Promise.all([f.tasks.lifecycle.stop(), second.lifecycle.stop()]);
  });

  it('keeps active work when editing a schedule and replaces a queued calendar run', async () => {
    const f = fixture();
    const active = await f.create('active', { schedule: { kind: 'daily', time: '01:00' } });
    const queued = await f.create('old time', { schedule: { kind: 'daily', time: '02:00' } });
    await f.start();
    await f.at(HOUR);
    await f.at(2 * HOUR);
    expect(f.store.readRuns(queued, 5)).toMatchObject([{ status: 'queued' }]);
    const schedule = { kind: 'daily', time: '03:00' } as const;
    await f.tasks.update({ task_id: active, expected_revision: 0, schedule });
    await f.tasks.update({ task_id: queued, expected_revision: 0, schedule });
    expect(f.store.readRuns(active, 5)).toMatchObject([{ status: 'admitted' }]);
    expect(f.store.readRuns(queued, 5)).toMatchObject([{ status: 'superseded' }]);
    expect(f.stopped).toEqual([]);
    await f.at(3 * HOUR);
    expect(f.store.readRuns(queued, 5)).toMatchObject([{ status: 'queued', planned_at: START + 3 * HOUR }, { status: 'superseded' }]);
    f.transition(active, 'completed');
    await f.at(3 * HOUR + 60_000);
    expect(f.admitted).toEqual(['active', 'old time']);
    await f.tasks.lifecycle.stop();
  });

  it('releases an approval slot, coalesces queue entries and prioritizes a manual run', async () => {
    const f = fixture();
    const a = await f.create('A');
    const b = await f.create('B', { schedule: { kind: 'daily', time: '10:00' } });
    const c = await f.create('C');
    const d = await f.create('D', { schedule: { kind: 'daily', time: '11:00' } });
    await f.start();
    await f.tasks.runNow(a);
    await f.tasks.runNow(b);
    f.transition(a, 'awaiting_approval');
    await f.at(1_000);
    expect((await f.tasks.list()).running_count).toBe(1);
    expect(f.admitted).toEqual(['A', 'B']);
    await f.at(HOUR);
    await f.at(2 * HOUR - 60_000);
    await f.at(2 * HOUR);
    expect(f.store.readRuns(a, 4).slice(0, 2)).toMatchObject([
      { status: 'skipped', reason: 'previous_awaiting_approval' }, { status: 'skipped', reason: 'previous_awaiting_approval' },
    ]);
    expect(f.store.readRuns(c, 4)).toMatchObject([{ status: 'queued' }, { status: 'superseded' }]);
    // 实时等待批准统一由 conversation-attention 发出，调度器不重复发第二条通知。
    expect(f.notifications.filter(event => event.kind === 'awaiting_approval')).toHaveLength(0);
    await f.tasks.runNow(d);
    f.transition(b, 'completed');
    await f.at(2 * HOUR + 1_000);
    expect(f.admitted).toEqual(['A', 'B', 'D']);
    f.transition(d, 'completed');
    await f.at(2 * HOUR + 2_000);
    expect(f.admitted[f.admitted.length - 1]).toBe('C');
    await f.at(3 * HOUR);
    expect(f.store.readRuns(c, 1)).toMatchObject([{ status: 'skipped', reason: 'previous_still_running' }]);
    await f.tasks.lifecycle.stop();
  });

  it('lets the existing approved execution resume before admitting a new task when a slot opens', async () => {
    const f = fixture();
    const a = await f.create('A');
    const b = await f.create('B');
    const c = await f.create('C');
    await f.start();
    await f.tasks.runNow(a);
    const waiting = f.transition(a, 'awaiting_approval');
    await f.tasks.runNow(b);
    await f.tasks.runNow(c);
    if (!waiting.conversation_id) throw new Error('Expected a waiting conversation');
    f.transition(a, 'running'); // Commands projects an accepted reply as processing.
    const resume = vi.fn();
    expect(f.tasks.deferApproval(waiting.conversation_id, resume)).toBe(true);
    await f.at(1_000);
    expect(resume).not.toHaveBeenCalled();
    expect((await f.tasks.list()).running_count).toBe(1);
    f.transition(b, 'completed');
    await f.at(2_000);
    expect(resume).toHaveBeenCalledOnce();
    expect(f.admitted).toEqual(['A', 'B']);
    f.transition(a, 'completed');
    await f.at(3_000);
    expect(f.admitted).toEqual(['A', 'B', 'C']);
    await f.tasks.lifecycle.stop();
  });

  it('pauses after model failures, finishes a one-time task and pauses an unread recurring task', async () => {
    const f = fixture();
    const a = await f.create('fail');
    const b = await f.create('one', { schedule: { kind: 'once', date: '2026-11-01', time: '04:00' } });
    const c = await f.create('unviewed', { schedule: { kind: 'daily', time: '05:00' } });
    await f.start();
    f.setModelAvailable(false);
    for (const hour of [1, 2, 3]) await f.at(hour * HOUR);
    expect(f.store.read(a)).toMatchObject({ enabled: false, consecutive_failures: 3, paused_reason: 'failures' });
    expect(f.store.readRuns(a, 1)).toMatchObject([{ status: 'failed', reason: 'model_unavailable' }]);
    f.setModelAvailable(true);
    await f.at(4 * HOUR);
    f.transition(b, 'completed');
    await f.at(4 * HOUR + 1_000);
    expect(f.store.read(b)).toMatchObject({ enabled: false, paused_reason: 'one_shot_done' });
    await f.at(5 * HOUR);
    f.transition(c, 'completed');
    await f.at(5 * HOUR + 1_000);
    await f.at(14 * DAY + 5 * HOUR + 1_000);
    expect(f.store.read(c)).toMatchObject({ enabled: false, paused_reason: 'unviewed' });
    expect(f.notifications).toContainEqual({ kind: 'auto_paused', task_id: c, task_name: 'unviewed', cause: 'unviewed' });
    await f.tasks.lifecycle.stop();
  });

  it('keeps a one-time task scheduled after a failed or interrupted manual trial, and finishes it at its time', async () => {
    const f = fixture();
    const id = await f.create('trial', { schedule: { kind: 'once', date: '2026-11-01', time: '04:00' } });
    await f.start();
    f.setModelAvailable(false);
    await f.tasks.runNow(id);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ trigger: 'manual', status: 'failed' }]);
    f.setModelAvailable(true);
    await f.tasks.runNow(id);
    f.transition(id, 'interrupted');
    await f.at(1_000);
    expect(f.store.read(id)).toMatchObject({ enabled: true, paused_reason: null });
    await f.at(4 * HOUR);
    f.transition(id, 'completed');
    await f.at(4 * HOUR + 1_000);
    expect(f.store.read(id)).toMatchObject({ enabled: false, paused_reason: 'one_shot_done' });
    await f.tasks.lifecycle.stop();
  });

  it.each(['failed', 'interrupted'] as const)('finishes the consumed one-time schedule when the overlapping trial is %s', async outcome => {
    const f = fixture();
    const id = await f.create('trial', { schedule: { kind: 'once', date: '2026-11-01', time: '04:00' } });
    await f.start();
    await f.at(4 * HOUR - 60_000);
    await f.tasks.runNow(id);
    await f.at(4 * HOUR);
    expect((await f.tasks.list()).tasks[0].state).toBe('running');
    f.transition(id, outcome);
    await f.at(4 * HOUR + 60_000);
    expect((await f.tasks.list()).tasks[0]).toMatchObject({ state: 'finished', next_run_at: null });
    await f.at(5 * HOUR);
    expect(f.store.readRuns(id, 5)).toMatchObject([
      { trigger: 'schedule', status: 'skipped', reason: 'previous_still_running' },
      { trigger: 'manual', status: outcome },
    ]);
    expect(f.admitted).toEqual(['trial']);
    await f.tasks.lifecycle.stop();
  });

  it('settles an older persisted one-time skip on restart without replaying the occurrence', async () => {
    const f = fixture();
    const id = await f.create('restart', { schedule: { kind: 'once', date: '2026-11-01', time: '04:00' } });
    await f.start();
    await f.at(4 * HOUR - 60_000);
    await f.tasks.runNow(id);
    f.transition(id, 'awaiting_approval');
    await f.at(4 * HOUR);
    await f.tasks.lifecycle.stop();
    // 旧版已经写入跳过与中断历史，但仍将这一代计划保存为启用。
    f.db.prepare('UPDATE scheduled_tasks SET enabled = 1, paused_reason = NULL WHERE id = ?').run(id);
    const restarted = f.owner();
    await f.start(restarted);
    expect((await restarted.list()).tasks[0]).toMatchObject({ state: 'finished', next_run_at: null });
    expect(f.store.readRuns(id, 5)).toMatchObject([
      { status: 'skipped', reason: 'previous_awaiting_approval' }, { status: 'interrupted', reason: 'app_quit' },
    ]);
    expect(f.admitted).toEqual(['restart']);
    await restarted.lifecycle.stop();
  });

  it('keeps manual runs available with the development scheduler disabled and ignores paused time', async () => {
    const f = fixture();
    const id = await f.create('manual');
    const disabled = f.owner(false);
    await f.start(disabled);
    await f.at(3 * HOUR, disabled);
    expect((await disabled.list()).scheduler_enabled).toBe(false);
    expect(f.store.readRuns(id, 5)).toEqual([]);
    await disabled.runNow(id);
    f.transition(id, 'completed');
    await f.at(3 * HOUR + 1_000, disabled);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ trigger: 'manual', status: 'completed' }]);
    await disabled.setEnabled(id, false);
    await disabled.lifecycle.stop();
    await f.at(9 * HOUR, f.tasks);
    await f.start();
    await f.tasks.setEnabled(id, true);
    await f.at(10 * HOUR);
    expect(f.store.readRuns(id, 5)).toMatchObject([{ planned_at: START + 10 * HOUR }, { trigger: 'manual' }]);
    await f.tasks.lifecycle.stop();
  });

  it('folds before paging, clears unread on open and cleans runs when their task or project is deleted', async () => {
    const f = fixture();
    const a = await f.create('A');
    await f.start();
    await f.at(HOUR);
    const first = f.transition(a, 'completed');
    await f.at(HOUR + 1_000);
    await f.eventStore.ensureConversation('ordinary', [], 'project');
    await f.at(2 * HOUR);
    const second = f.transition(a, 'completed');
    await f.at(2 * HOUR + 1_000);
    f.db.prepare('UPDATE conversations SET last_event_at = CASE conversation_id WHEN ? THEN ? WHEN ? THEN ? ELSE ? END')
      .run(first.conversation_id, START + HOUR, second.conversation_id, START + 2 * HOUR, START + HOUR + 500);
    const page = await f.eventStore.listConversations({ projectId: 'project', limit: 1 });
    expect(page.conversations).toMatchObject([{ conversation_id: second.conversation_id, scheduled_task: { task_id: a, unread_count: 2 } }]);
    const final = await f.eventStore.listConversations({ projectId: 'project', limit: 1, cursor: page.nextCursor });
    expect(final).toMatchObject({ conversations: [{ conversation_id: 'ordinary' }], hasMore: false });
    if (second.conversation_id === null || first.conversation_id === null) throw new Error('Expected real conversation IDs');
    await f.tasks.markViewed(second.conversation_id);
    expect(f.store.runFacts(a).unread_count).toBe(1);
    f.db.prepare('DELETE FROM conversations WHERE conversation_id = ?').run(first.conversation_id);
    expect(f.store.readRunAt(a, first.planned_at)?.conversation_id).toBeNull();
    await f.tasks.runNow(a);
    const active = f.transition(a, 'running');
    expect(await f.tasks.delete({ task_id: a, stop_running: true })).toEqual({ ok: true, stopped_runs: 1 });
    expect(f.stopped).toContain(active.id);
    expect(f.store.readRuns(a, 10)).toEqual([]);
    expect(await f.eventStore.getConversationMetadata(second.conversation_id)).toBeTruthy();
    const b = await f.create('Project removal');
    await f.tasks.runNow(b);
    const projectRun = f.transition(b, 'running');
    await f.tasks.withProjectDeletion('project', async stop => { await stop(); f.db.exec("DELETE FROM projects WHERE id = 'project'"); });
    expect(f.stopped).toContain(projectRun.id);
    expect(f.store.read(b)).toBeUndefined();
    expect(f.store.readRuns(b, 5)).toEqual([]);
    await f.tasks.lifecycle.stop();
  });

  it('adds the user-agent column to an old table without losing tasks or runs and round-trips user agents', () => {
    const db = new Database(':memory:');
    closers.push(() => db.close());
    db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('project'); CREATE TABLE conversations(conversation_id TEXT PRIMARY KEY)");
    const statements = getScheduledTaskSchemaProviders()[0]?.getSchema() ?? [];
    const taskDdl = statements.find(statement => statement.includes('CREATE TABLE IF NOT EXISTS scheduled_tasks'));
    if (!taskDdl) throw new Error('Missing scheduled_tasks DDL');
    db.exec(taskDdl.replace('      custom_agent_id TEXT,\n', ''));
    for (const statement of statements) {
      if (statement.includes('scheduled_task_runs')) db.exec(statement);
    }
    db.prepare(`INSERT INTO scheduled_tasks (id, project_id, name, prompt, agent, model_config_id, schedule_kind,
      cron_expr, one_shot_at, schedule_json, missed_policy, permission_level, enabled, paused_reason, consecutive_failures,
      last_viewed_at, unviewed_since_at, checked_through_at, checked_timezone, checked_timezone_offset, latest_checked_at,
      schedule_generation, created_by_kind, created_conversation_id, created_run_id, updated_run_id, changes_json,
      created_at, updated_at, revision, deleted_at) VALUES ('old-task', 'project', 'Old', 'Prompt', 'default', NULL,
      'cron', '0 9 * * *', NULL, '{"kind":"hourly","every_hours":1,"minute":0}', 'run_latest', 'standard', 1, NULL, 0,
      NULL, 100, 100, NULL, NULL, 0, 0, 'user', NULL, NULL, NULL, '[]', 100, 100, 0, NULL)`).run();
    db.prepare(`INSERT INTO scheduled_task_runs (id, task_id, planned_at, trigger, status, skipped_count,
      permission_level, schedule_generation) VALUES ('old-run', 'old-task', 100, 'schedule', 'completed', 1, 'standard', 0)`).run();

    completeScheduledTaskSchema(db);
    const store = createSqliteScheduledTasks(db);
    const old = store.read('old-task');
    expect(old).toMatchObject({ id: 'old-task', name: 'Old', agent: 'default' });
    expect(store.readRuns('old-task', 5)).toMatchObject([{ id: 'old-run', status: 'completed' }]);
    if (!old) throw new Error('Missing old task');
    store.write({ ...old, agent: 'custom:agent-1' });
    expect(store.read('old-task')?.agent).toBe('custom:agent-1');
    expect(db.prepare('SELECT agent, custom_agent_id FROM scheduled_tasks WHERE id = ?').get('old-task'))
      .toEqual({ agent: 'default', custom_agent_id: 'agent-1' });
  });

  it('skips deleted user agents without advancing checks, rejects unavailable mutations, and catches up by missed policy after restore', async () => {
    const f = fixture();
    f.setCustomAgent('agent-1');
    const latest = await f.create('custom latest', { agent: 'custom:agent-1', missed_policy: 'run_latest' });
    const skip = await f.create('custom skip', { agent: 'custom:agent-1', missed_policy: 'skip' });
    const paused = await f.create('custom paused', { agent: 'custom:agent-1' });
    await f.tasks.setEnabled(paused, false);
    await f.start();

    f.deleteCustomAgent('agent-1');
    await f.at(HOUR);
    await f.at(2 * HOUR);
    expect(f.store.readRuns(latest, 5)).toEqual([]);
    expect(f.store.read(latest)?.checked_through_at).toBe(START);
    const tasks = (await f.tasks.list()).tasks;
    expect(tasks.find(task => task.id === latest)).toMatchObject({
      state: 'paused_agent_deleted', agent_unavailable: true, next_run_at: null,
    });
    expect(tasks.find(task => task.id === skip)).toMatchObject({
      state: 'paused_agent_deleted', agent_unavailable: true, next_run_at: null,
    });
    expect(tasks.find(task => task.id === paused)).toMatchObject({ state: 'paused', agent_unavailable: true });

    expect(await f.tasks.update({ task_id: latest, expected_revision: 0, name: 'renamed' }))
      .toMatchObject({ ok: true, task: { name: 'renamed', state: 'paused_agent_deleted', agent_unavailable: true } });
    expect(await f.tasks.update({ task_id: skip, expected_revision: 0, agent: 'custom:deleted' }))
      .toMatchObject({ ok: false, code: 'agent_unavailable' });
    expect(await f.tasks.runNow(latest)).toMatchObject({ ok: false, code: 'agent_unavailable' });
    expect(await f.tasks.setEnabled(paused, true)).toMatchObject({ ok: false, code: 'agent_unavailable' });
    expect(await f.tasks.create({ name: 'bad', prompt: 'Do the scheduled work', project_id: 'project',
      agent: 'custom:missing', model_config_id: null, schedule: { kind: 'hourly', every_hours: 1, minute: 0 },
      missed_policy: 'run_latest', permission_level: 'standard' }))
      .toMatchObject({ ok: false, code: 'agent_unavailable' });

    // 应用一直开着、每分钟都在检查；恢复后的第一次检查不是休眠唤醒，错过的仍要按补跑设置处理。
    await f.at(2 * HOUR + 4 * 60_000);
    f.setCustomAgent('agent-1');
    await f.at(2 * HOUR + 5 * 60_000);
    expect(f.admitted).toEqual(['renamed']);
    expect(f.store.readRuns(latest, 1)).toMatchObject([{ trigger: 'catch_up', planned_at: START + 2 * HOUR }]);
    expect(f.store.readRuns(skip, 5)).toMatchObject([{ status: 'skipped', reason: 'missed_policy_skip' }]);
    expect(f.store.read(skip)?.checked_through_at).toBe(START + 2 * HOUR + 5 * 60_000);
    expect(f.store.read(latest)?.checked_through_at).toBe(START + 2 * HOUR + 5 * 60_000);
    await f.tasks.lifecycle.stop();
  });
}, 30_000);
