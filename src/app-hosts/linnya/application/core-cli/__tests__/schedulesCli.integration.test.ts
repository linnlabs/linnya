import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import type { CommandPermissionLevel } from '@app/schemas';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { ScheduledTaskSchema, type ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import { afterEach, describe, expect, it } from 'vitest';
import { createCommandRunPermissionSnapshot, DEFAULT_COMMAND_PERMISSION_SETTINGS } from 'src/domains/commands/features/permission-settings';
import { AGENT_DEFINITION } from '../../../agent-registry/agents/default';
import { createProjectScriptFolders } from '../../../adapters/commands/production-runtime/orchestration/createProjectScriptFolders';
import { createScheduledCommandPort } from '../../../adapters/commands/production-runtime/orchestration/createScheduledCommandPort';
import { SQLiteEventStore } from '../../../adapters/persistence/event-store';
import { getConversationSchemaProviders } from '../../../adapters/persistence/event-store/schema-providers';
import { SqliteRunDescriptorStore } from '../../../adapters/persistence/run-descriptors';
import { getRunDescriptorSchemaProviders } from '../../../adapters/persistence/run-descriptors/schema-providers';
import { getScheduledTaskSchemaProviders } from '../../../adapters/persistence/scheduled-tasks/schema-providers';
import { createSqliteScheduledTasks } from '../../../adapters/persistence/scheduled-tasks/sqliteScheduledTasks';
import { runnableDefinitionToAgentSpec } from '../../../adapters/runtime/agentDefinitionToAgentSpec';
import { RunDescriptorSchema } from '../../run-resumption';
import { createScheduledTasks } from '../../scheduled-tasks';
import { prepareSchedulesCli } from '../orchestration/prepareSchedulesCli';

const closers: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close(); });

const START = Date.parse('2026-12-25T01:00:00Z');
const CONVERSATION = 'conversation-1';
const EVERY_FIVE_MINUTES = ['--cron', '*/5 * * * *'];

/** 真实 SQLite、真实脚本文件夹和保存前核对；只有进程启动是假的。 */
async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'schedules-cli-')));
  closers.push(() => rm(root, { recursive: true, force: true }));
  const db = new Database(':memory:');
  closers.push(() => { db.close(); });
  db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE assets(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('project'), ('other')");
  for (const provider of [...getConversationSchemaProviders(), ...getRunDescriptorSchemaProviders(), ...getScheduledTaskSchemaProviders()]) {
    for (const ddl of provider.getSchema()) db.exec(ddl);
  }
  await new SQLiteEventStore(db, true).ensureConversation(CONVERSATION, [], 'project');

  let now = START;
  let timer = true;
  let localFolder: { path: string; displayPath: string; available: boolean } | undefined;
  const started: string[][] = [];
  const notifications: ScheduledTaskNotification[] = [];
  const store = createSqliteScheduledTasks(db);
  const port = createScheduledCommandPort({
    folders: createProjectScriptFolders({ read: async () => localFolder }, path.join(root, 'managed')),
    runtime: {
      platformRuntime: { schema_version: 1, platform: 'darwin' },
      shell: { platform: 'macos', shell_semantics_id: 'zsh' },
      environment: { revision: '1', entries: {} },
    },
  });
  const tasks = createScheduledTasks({
    store, customAgent: () => null, schedulerEnabled: true, now: () => now, timezone: () => 'Asia/Taipei',
    projectExists: id => id === 'project', defaultModel: () => 'model', modelAvailable: id => id === 'model',
    command: { ...port, async execute({ command }) { started.push(command.args); return { kind: 'exited', exit_code: 0 }; } },
    execution: { start: async () => { throw new Error('No Agent run expected'); }, read: async () => new Map(), stop: async () => undefined },
    settings: { read: () => ({ max_concurrent_runs: 1 }), write() {} },
    usage: () => null, storage: () => null, publish() {}, notify: async event => { notifications.push(event); },
    logError: (message, error) => { throw new Error(`${message}: ${String(error)}`); },
  });
  tasks.lifecycle.start();
  closers.push(() => tasks.lifecycle.stop());
  const readTasks = () => (timer ? tasks : { ...tasks, timerRunning: () => false });

  const runs = new SqliteRunDescriptorStore(db);
  let runCount = 0;
  async function openRun(level: CommandPermissionLevel): Promise<string> {
    const runId = RunIdSchema.parse(`run-${runCount += 1}`);
    db.prepare("INSERT INTO runs (id, conversation_id, kind, status, start_ts) VALUES (?, ?, 'agent', 'running', ?)").run(runId, CONVERSATION, now);
    await runs.insert(RunDescriptorSchema.parse({
      schemaVersion: 1, runId, conversationId: CONVERSATION, turnId: `turn-${runId}`, createdAt: now,
      agentSpec: runnableDefinitionToAgentSpec(AGENT_DEFINITION),
      request: { query: 'q', promptKey: 'default', frozenSystemPrompt: 'frozen' },
      historyEventIds: [], incomingEventIds: [], runContext: { runId, traceId: 'trace', tags: {} },
      toolContextPatch: {}, executorLocal: {},
      commandPermission: { status: 'available', snapshot: createCommandRunPermissionSnapshot({
        settings: { ...DEFAULT_COMMAND_PERMISSION_SETTINGS, permission_level: level },
        rootAgentRunId: CommandAgentRunIdSchema.parse(runId), capturedAtMs: now }) },
      compatibility: { hostVersion: 'test', frameworkVersion: 'test', agentConfiguration: {}, models: {}, plugins: [], skills: {} },
    }));
    return runId;
  }

  async function run(environment: LinnyaCommandEnvironment, argv: readonly string[], { level = 'standard', projectId = 'project' }: {
    level?: CommandPermissionLevel; projectId?: string;
  } = {}) {
    const prepared = prepareSchedulesCli({ db, argv, environment, readTasks });
    const result = prepared.status === 'completed' ? prepared.result : await prepared.plan.execute({
      projectId, conversationId: CONVERSATION, agentRunId: await openRun(level), hostContext: {}, signal: new AbortController().signal,
    });
    return { ...result, json: result.stdout.startsWith('{') ? JSON.parse(result.stdout) : undefined };
  }

  async function writeScript(folder: string, name = '库存.mjs') {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, name), 'process.exit(0)');
  }

  return {
    root, tasks, store, started, notifications, writeScript,
    outside: (argv: readonly string[], options?: Parameters<typeof run>[2]) => run('terminal', argv, options),
    inside: (argv: readonly string[], options?: Parameters<typeof run>[2]) => run('agent_shell', argv, options),
    stopTimer: () => { timer = false; },
    bindFolder: (folder: string, available = true) => { localFolder = { path: folder, displayPath: folder, available }; },
    async advance(minutes: number) { now += minutes * 60_000; await tasks.tick(); await tasks.tick(); },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function createOutside(f: Fixture, extra: readonly string[] = []) {
  const { json: folder } = await f.outside(['folder']);
  await f.writeScript(folder.path);
  const created = await f.outside(['create', '--name', '库存', ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs', '--arg=--region', '--arg=华 东', ...extra]);
  expect(created.stderr).toBe('');
  return created.json;
}

describe('linnya schedules from a terminal outside Linnya', () => {
  it('builds a script task from nothing, and it runs only after the user turned it on', async () => {
    const f = await fixture();
    const folder = await f.outside(['folder']);
    expect(folder.json).toEqual({ path: expect.stringContaining(path.join(f.root, 'managed')), source: 'linnya' });
    await f.writeScript(folder.json.path);

    const task = await createOutside(f);
    expect(task).toMatchObject({
      name: '库存', state: 'awaiting_enable', execution: 'command', permission_level: 'standard', next_run_at: null,
      command: { program: 'node', entry: '库存.mjs', cwd: folder.json.path, args: ['--region', '华 东'], timeout_seconds: 60 },
    });
    // 找用户的只有这一条通知；用户启用前再改不重复打扰。
    const asked = [{ kind: 'awaiting_enable', task_id: task.id, task_name: '库存' }];
    expect(f.notifications).toEqual(asked);
    await f.outside(['update', task.id, '--timeout-seconds', '30']);
    await f.outside(['update', task.id, '--timeout-seconds', '60']);
    expect(f.notifications).toEqual(asked);
    // 关着也看得到按计划会是哪几次，时间带这台电脑的时差。
    expect(task.schedule_preview[0]).toBe('2026-12-25T09:05:00+08:00');
    expect(task.notice).toContain('off until the user turns it on');

    await f.advance(10);
    expect(f.started).toEqual([]);
    for (const argv of [['run-now', task.id], ['resume', task.id]]) {
      expect(await f.outside(argv)).toMatchObject({ exitCode: 77, stderr: expect.stringContaining('user_only') });
    }
    expect(f.started).toEqual([]);

    await f.tasks.setEnabled(task.id, true);
    await f.advance(5);
    expect(f.started).toEqual([['--region', '华 东']]);
    const { json: history } = await f.outside(['runs', task.id]);
    expect(history).toMatchObject({ has_more: false, runs: [{
      status: 'completed', trigger: 'schedule', planned_at: '2026-12-25T09:15:00+08:00', command_result: { kind: 'exited', exit_code: 0 },
    }] });
    expect((await f.outside(['run-now', task.id])).json.notice).toContain('linnya schedules runs');
    await f.advance(1);
    expect(f.started).toHaveLength(2);
  });

  it('keeps a task running when only its name or time changes, and turns it off again when its work changes', async () => {
    const f = await fixture();
    const { id } = await createOutside(f);
    await f.tasks.setEnabled(id, true);

    expect((await f.outside(['update', id, '--name', '库存同步', '--cron', '*/10 * * * *'])).json).toMatchObject({ name: '库存同步', state: 'scheduled' });
    // 重复写同样的内容不算改动。
    expect((await f.outside(['update', id, '--entry', '库存.mjs'])).json.state).toBe('scheduled');

    const changed = (await f.outside(['update', id, '--arg=--region', '--arg=华 北'])).json;
    expect(changed).toMatchObject({ state: 'awaiting_enable', command: { entry: '库存.mjs', args: ['--region', '华 北'], timeout_seconds: 60 } });
    await f.advance(30);
    expect(f.started).toEqual([]);
    expect(f.notifications).toEqual(Array(2).fill({ kind: 'awaiting_enable', task_id: id, task_name: expect.any(String) }));
    // 等用户启用的排在前面，不会沉到有下次运行时间的任务后面。
    await f.inside(['create', '--name', '晚一点', '--cron', '0 9 * * *', '--entry', '库存.mjs']);
    expect((await f.outside(['list'])).json.tasks).toMatchObject([{ id, state: 'awaiting_enable' }, { name: '晚一点', state: 'scheduled' }]);

    await f.tasks.setEnabled(id, true);
    expect((await f.outside(['show', id])).json.state).toBe('scheduled');
  });

  it('asks the user again when a finished one-time task gets new work and a new time', async () => {
    const f = await fixture();
    const { json: folder } = await f.outside(['folder']);
    await f.writeScript(folder.path);
    const { json: { id } } = await f.outside(['create', '--name', '一次', '--once', '2026-12-25T09:05', '--entry', '库存.mjs']);
    await f.tasks.setEnabled(id, true);
    await f.advance(5);
    expect((await f.outside(['show', id])).json).toMatchObject({ state: 'finished', run_count: 1 });
    f.notifications.length = 0;

    // 没有新时间就谈不上启用，先不打扰用户。
    expect((await f.outside(['update', id, '--arg=a'])).json).toMatchObject({ state: 'finished', notice: expect.stringContaining('new time with --once') });
    expect(f.notifications).toEqual([]);
    expect((await f.outside(['update', id, '--once', '2026-12-25T09:30'])).json).toMatchObject({ state: 'awaiting_enable', enabled: false });
    expect(f.notifications).toEqual([{ kind: 'awaiting_enable', task_id: id, task_name: '一次' }]);
    await f.advance(30);
    expect(f.started).toHaveLength(1);
  });

  it('hands a finished one-time task back to the user when only its time changes', async () => {
    const f = await fixture();
    const { json: folder } = await f.outside(['folder']);
    await f.writeScript(folder.path);
    const { json: { id } } = await f.outside(['create', '--name', '一次', '--once', '2026-12-25T09:05', '--entry', '库存.mjs']);
    await f.tasks.setEnabled(id, true);
    await f.advance(5);
    f.notifications.length = 0;

    // 外部自己启用不了；停在“已暂停”又不提示，它就再也不会运行。
    const again = (await f.outside(['update', id, '--once', '2026-12-25T09:30'])).json;
    expect(again).toMatchObject({ state: 'awaiting_enable', enabled: false, notice: expect.stringContaining('until the user turns it on') });
    await f.outside(['update', id, '--once', '2026-12-25T09:20']);
    expect(f.notifications).toEqual([{ kind: 'awaiting_enable', task_id: id, task_name: '一次' }]);
    await f.tasks.setEnabled(id, true);
    await f.advance(15);
    expect(f.started).toHaveLength(2);
  });

  it('drops a run the user had queued when an outside caller changes the work before it starts', async () => {
    const f = await fixture();
    const { id } = await createOutside(f);
    await f.tasks.setEnabled(id, true);
    await f.advance(5);
    expect(f.started).toHaveLength(1);
    const [finished] = f.store.readRuns(id, 1);
    if (!finished) throw new Error('Expected a run');
    const plannedAt = finished.planned_at + 1;
    f.store.writeRun({ ...finished, id: 'queued-by-user', planned_at: plannedAt, planned_local: null, trigger: 'manual', status: 'queued', ended_at: null });

    await f.outside(['update', id, '--arg=--region']);
    await f.advance(5);
    expect(f.started).toHaveLength(1);
    expect(f.store.readRunAt(id, plannedAt)).toMatchObject({ id: 'queued-by-user', status: 'superseded' });
  });

  it('pauses at once, and leaves turning on, deleting and raising permission to the user', async () => {
    const f = await fixture();
    const { id } = await createOutside(f);
    await f.tasks.setEnabled(id, true);
    // 已经开着的不用再开，照实返回。
    expect((await f.outside(['resume', id])).json).toMatchObject({ state: 'scheduled', enabled: true });
    expect((await f.outside(['pause', id])).json).toMatchObject({ state: 'paused', notice: expect.stringContaining('Only the user can turn it on') });
    // 停着也能试跑，但成功不等于以后会按计划运行。
    expect((await f.outside(['run-now', id])).json).toMatchObject({ enabled: false, notice: expect.stringContaining('will not run on its schedule') });
    await f.advance(1);
    const refused = [['resume', id], ['delete', id], ['update', id, '--permission', 'full_access'],
      ['create', '--name', 'x', '--prompt', 'x', '--cron', '0 9 * * *', '--permission', 'full_access']];
    for (const argv of refused) {
      // 来源对话开到完全访问也一样。
      expect(await f.outside(argv, { level: 'full_access' }), argv.join(' ')).toMatchObject({ exitCode: 77 });
    }
    expect((await f.tasks.list()).tasks).toMatchObject([{ id, state: 'paused', permission_level: 'standard' }]);
    // 对话开到完全访问时，默认档位也只到“标准”。
    expect((await f.outside(['create', '--name', 'y', '--prompt', 'x', '--cron', '0 9 * * *'], { level: 'full_access' })).json)
      .toMatchObject({ execution: 'agent', state: 'awaiting_enable', permission_level: 'standard' });
  });

  it('says exactly what to correct, before anything is saved', async () => {
    const f = await fixture();
    await createOutside(f);
    const create = ['create', '--name', 'x'];
    const cases: ReadonlyArray<readonly [readonly string[], number, RegExp]> = [
      [['create'], 2, /create still needs --name, a time \(--once, --cron or --schedule\), what to run/u],
      [['remove'], 2, /Unknown command "remove"/u],
      [['show'], 2, /linnya schedules show <id>/u],
      [['list', '--limit', '3'], 2, /--limit is not an option of list/u],
      [['update', 'id'], 2, /at least one thing to change/u],
      [[...create, ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs', '--timeout-seconds', '900'], 2, /^--timeout-seconds: /u],
      [[...create, ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs', '--permission', 'admin'], 2, /^--permission: /u],
      [[...create, '--cron', '* * * * *', '--entry', '库存.mjs'], 1, /invalid_schedule/u],
      [[...create, '--once', '2027-13-01T09:00', '--entry', '库存.mjs'], 2, /^--once: /u],
      [[...create, '--cron', '', '--entry', '库存.mjs'], 2, /^--cron: /u],
      [['update', 'id', '--name', 'x', '--revision', ''], 2, /--revision must be the number/u],
      [[...create, ...EVERY_FIVE_MINUTES, '--entry', '没有.mjs'], 1, /entry_unavailable: .*没有\.mjs/u],
      [[...create, ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs', '--cwd', '..'], 1, /directory_unavailable: .*existing folder inside/u],
      [[...create, ...EVERY_FIVE_MINUTES, '--program', 'python3'], 1, /program_unavailable: .*absolute path/u],
      [['show', 'missing'], 1, /task_not_found/u],
    ];
    for (const [argv, exitCode, message] of cases) {
      const result = await f.outside(argv);
      expect(result.exitCode, argv.join(' ')).toBe(exitCode);
      expect(result.stderr, argv.join(' ')).toMatch(message);
      expect(result.stdout).toBe('');
    }
    expect((await f.tasks.list()).tasks).toHaveLength(1);
  });

  it('works only on tasks of the named project and on the revision that was read', async () => {
    const f = await fixture();
    const { id, revision } = await createOutside(f);
    for (const argv of [['show', id], ['pause', id], ['update', id, '--name', 'x']]) {
      expect(await f.outside(argv, { projectId: 'other' })).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('task_not_found') });
    }
    expect((await f.outside(['list'], { projectId: 'other' })).json.tasks).toEqual([]);
    await f.outside(['update', id, '--name', '新名']);
    expect(await f.outside(['update', id, '--revision', String(revision), '--name', '旧名'])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('revision_conflict') });
    expect((await f.outside(['show', id])).json.name).toBe('新名');
  });

  it('uses the folder the user registered and does not fall back to another one when it cannot be opened', async () => {
    const f = await fixture();
    const chosen = path.join(f.root, '商品 库存');
    await f.writeScript(chosen);
    f.bindFolder(chosen);
    expect((await f.outside(['folder'])).json).toEqual({ path: chosen, source: 'project' });
    f.bindFolder(chosen, false);
    expect(await f.outside(['folder'])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('choose it again') });
    expect(await f.outside(['create', '--name', 'x', ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs']))
      .toMatchObject({ exitCode: 1, stderr: expect.stringContaining('directory_unavailable') });
  });

  it('tells the caller when tasks do not start by themselves in this Linnya', async () => {
    const f = await fixture();
    expect((await f.outside(['list'])).json).toMatchObject({ time_zone: 'Asia/Taipei', timer_running: true });
    f.stopTimer();
    expect((await f.outside(['list'])).json.timer_running).toBe(false);
    const { id, notice } = await createOutside(f);
    expect(notice).toContain('not starting tasks on their schedule');
    // 启用前 run-now 会被拒绝，不能说它还能用。
    expect(notice).not.toContain('run-now');
    await f.tasks.setEnabled(id, true);
    expect((await f.outside(['show', id])).json.notice).toContain('run-now still works');
  });
});

describe('linnya schedules in the shell of a Linnya conversation', () => {
  it('turns a task on when it creates it, because the user approves the command there', async () => {
    const f = await fixture();
    const { json: folder } = await f.inside(['folder']);
    expect(folder).toEqual({ path: expect.any(String), source: 'linnya', notice: expect.stringContaining('separate command') });
    await f.writeScript(folder.path);
    const { json: task } = await f.inside(['create', '--name', '库存', ...EVERY_FIVE_MINUTES, '--entry', '库存.mjs']);
    expect(task).toMatchObject({ state: 'scheduled', next_run_at: '2026-12-25T09:05:00+08:00' });
    expect(task.notice).toBeUndefined();
    await f.advance(5);
    expect(f.started).toHaveLength(1);
    expect((await f.inside(['update', task.id, '--arg=a'])).json.state).toBe('scheduled');
    expect((await f.inside(['pause', task.id])).json.notice).toContain('linnya schedules resume');
  });

  it('can turn on a task that waits for the user, and cannot go above the level of its conversation', async () => {
    const f = await fixture();
    const { id } = await createOutside(f);
    expect((await f.inside(['show', id])).json.notice).toContain('only when the user agrees');
    expect(await f.inside(['resume', id], { level: 'read_only' })).toMatchObject({ exitCode: 77, stderr: expect.stringContaining('permission_above_conversation') });
    expect((await f.inside(['resume', id])).json.state).toBe('scheduled');
    expect(ScheduledTaskSchema.parse((await f.tasks.list()).tasks[0]).state).toBe('scheduled');
  });

  it('gives each entry point its own rules in the help', async () => {
    const f = await fixture();
    const inside = (await f.inside(['--help'])).stdout;
    const outside = (await f.outside(['create', '--help'])).stdout;
    expect(inside).toContain('each ask the user once');
    expect((await f.inside(['help'])).stdout).toBe(inside);
    expect(inside).not.toContain('The user turns tasks on, not you');
    expect(outside).toContain('The user turns tasks on, not you');
    expect(outside).not.toContain('each ask the user once');
  });
});
