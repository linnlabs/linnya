import Database from 'better-sqlite3';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import { createProjectScriptFolders } from '../../../adapters/commands/production-runtime/orchestration/createProjectScriptFolders';
import { createScheduledCommandPort } from '../../../adapters/commands/production-runtime/orchestration/createScheduledCommandPort';
import { getConversationSchemaProviders } from '../../../adapters/persistence/event-store/schema-providers';
import { getScheduledTaskSchemaProviders } from '../../../adapters/persistence/scheduled-tasks/schema-providers';
import { createSqliteScheduledTasks } from '../../../adapters/persistence/scheduled-tasks/sqliteScheduledTasks';
import { createNodeFolderWatchPort } from '../../../adapters/scheduled-tasks/createNodeFolderWatchPort';
import {
  createScheduledTasks,
  type FolderWatchPort,
  type ScheduledCommandPort,
  type ScheduledExecutionFact,
} from '..';

const START = Date.parse('2026-11-01T00:00:00Z');
const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function createFakeFolderWatchPort() {
  const handles: Array<{
    readonly directory: string;
    closed: boolean;
    emitChange(): void;
    emitError(error: unknown): void;
  }> = [];

  const port: FolderWatchPort = {
    watch(directory, handlers) {
      const handle = {
        directory,
        closed: false,
        emitChange: () => handlers.onChange(),
        emitError: (error: unknown) => handlers.onError(error),
      };
      handles.push(handle);
      return {
        close() {
          handle.closed = true;
        },
      };
    },
  };

  return {
    port,
    handles,
    activeHandles: () => handles.filter(handle => !handle.closed),
  };
}

async function createWatchFixture(options: {
  readonly realFsWatch?: boolean;
  readonly execute?: ScheduledCommandPort['execute'];
  readonly schedulerEnabled?: boolean;
} = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'linnya-watch-sched-')));
  cleanups.push(() => rm(root, { recursive: true, force: true }));

  const projectRoot = path.join(root, 'project-root');
  const inbox = path.join(projectRoot, 'inbox');
  const inboxAlt = path.join(projectRoot, 'inbox-alt');
  const scripts = path.join(projectRoot, 'scripts');
  const outputFile = path.join(projectRoot, 'runs.log');
  await Promise.all([mkdir(inbox, { recursive: true }), mkdir(inboxAlt, { recursive: true }), mkdir(scripts, { recursive: true })]);

  const entryPath = path.join(scripts, 'sync.mjs');
  await writeFile(
    entryPath,
    [
      "import fs from 'node:fs';",
      `fs.appendFileSync(${JSON.stringify(outputFile)}, JSON.stringify(process.argv.slice(2)) + '\\n');`,
    ].join('\n'),
  );

  let registeredFolder: { path: string; displayPath: string; available: boolean } | undefined = {
    path: projectRoot,
    displayPath: projectRoot,
    available: true,
  };

  const realCommandPort = createScheduledCommandPort({
    folders: createProjectScriptFolders(
      { read: async () => registeredFolder },
      path.join(root, 'managed'),
    ),
    runtime: {
      platformRuntime: { schema_version: 1, platform: 'darwin' },
      shell: { platform: 'macos', shell_semantics_id: 'zsh' },
      environment: { revision: '1', entries: { PATH: '/usr/bin:/bin' } },
    },
  });

  const commandPort: ScheduledCommandPort = options.execute
    ? { ...realCommandPort, execute: options.execute }
    : realCommandPort;

  const db = new Database(':memory:');
  cleanups.push(() => {
    db.close();
  });
  db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE assets(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('project')");
  for (const provider of [...getConversationSchemaProviders(), ...getScheduledTaskSchemaProviders()]) {
    for (const ddl of provider.getSchema()) db.exec(ddl);
  }

  const fakeWatch = createFakeFolderWatchPort();
  const folderWatch = options.realFsWatch ? createNodeFolderWatchPort() : fakeWatch.port;
  const store = createSqliteScheduledTasks(db);
  const notifications: ScheduledTaskNotification[] = [];
  const facts = new Map<string, ScheduledExecutionFact>();
  const publish = vi.fn();
  let wallClock = START;
  let concurrency = 1;

  function openOwner(schedulerEnabled = options.schedulerEnabled ?? true, customFolderWatch = folderWatch) {
    const tasks = createScheduledTasks({
      store: createSqliteScheduledTasks(db),
      schedulerEnabled,
      now: () => wallClock,
      timezone: () => 'UTC',
      projectExists: id => id === 'project',
      customAgent: () => null,
      defaultModel: () => 'model',
      modelAvailable: () => true,
      execution: {
        async start(_task, run, _model, prepared) {
          const conversation = `conv:${run.id}`;
          prepared(conversation);
          facts.set(run.id, { state: 'running', runId: run.id });
          return run.id;
        },
        async read(runs) {
          return new Map(runs.map(run => [run.id, facts.get(run.id) ?? { state: 'missing', runId: null }]));
        },
        async stop(_conversationId, runId) {
          facts.set(runId, { state: 'interrupted', runId });
        },
      },
      command: commandPort,
      folderWatch: customFolderWatch,
      settings: {
        read: () => ({ max_concurrent_runs: concurrency }),
        write: next => {
          concurrency = next.max_concurrent_runs ?? concurrency;
        },
      },
      usage: () => null,
      storage: () => null,
      publish,
      notify: async event => {
        notifications.push(event);
      },
      logError: (message, error) => {
        throw new Error(`${message}: ${String(error)}`);
      },
    });
    cleanups.push(() => tasks.lifecycle.stop());
    return tasks;
  }

  const tasks = openOwner();

  async function createWatchedTask(overrides: {
    name?: string;
    cwd?: string;
    entry?: string;
    args?: string[];
    watch_folder?: boolean;
    permission_level?: 'read_only' | 'standard' | 'full_access';
    schedule?: { kind: 'cron'; expression: string } | { kind: 'once'; date: string; time: string };
  } = {}, actor?: Parameters<typeof tasks.create>[1]) {
    const result = await tasks.create(
      {
        project_id: 'project',
        name: overrides.name ?? '收件箱同步',
        command: {
          program: 'node',
          entry: overrides.entry ?? '../scripts/sync.mjs',
          cwd: overrides.cwd ?? 'inbox',
          args: overrides.args ?? ['--batch', '华东'],
          timeout_seconds: 15,
        },
        schedule: overrides.schedule ?? { kind: 'cron', expression: '*/5 * * * *' },
        missed_policy: 'run_latest',
        permission_level: overrides.permission_level ?? 'standard',
        watch_folder: overrides.watch_folder ?? true,
      },
      actor,
    );
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    return result.task;
  }

  return {
    root,
    projectRoot,
    inbox,
    inboxAlt,
    scripts,
    entryPath,
    outputFile,
    db,
    store,
    tasks,
    fakeWatch,
    notifications,
    publish,
    openOwner,
    createWatchedTask,
    getNow: () => wallClock,
    setNow: (value: number) => {
      wallClock = value;
    },
    advanceNow: (ms: number) => {
      wallClock += ms;
    },
    rebindProjectFolder: (next: string | undefined, available = true) => {
      registeredFolder = next ? { path: next, displayPath: next, available } : undefined;
    },
  };
}

describe.runIf(process.platform === 'darwin')('real directory fs.watch end-to-end integration', () => {
  it('ignores hidden/lock/temp downloads, coalesces real file writes into one folder_change run without passing paths and preserves schedule', async () => {
    const f = await createWatchFixture({ realFsWatch: true });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    const task = await f.createWatchedTask();
    expect(task).toMatchObject({
      watch_folder: true,
      watch_status: 'watching',
      next_run_at: START + 300_000,
    });
    expect(task.watch_reason).toBeUndefined();

    // 写入隐藏文件、办公锁和临时下载文件，安静期后不应触发任何额外运行。
    await Promise.all([
      writeFile(path.join(f.inbox, '.DS_Store'), 'noise'),
      writeFile(path.join(f.inbox, '~$预算.xlsx'), 'lock'),
      writeFile(path.join(f.inbox, 'report.csv.crdownload'), 'partial'),
      writeFile(path.join(f.inbox, 'archive.zip.part'), 'partial'),
      writeFile(path.join(f.inbox, 'draft.tmp'), 'tmp'),
    ]);
    await new Promise(resolve => setTimeout(resolve, 1_300));
    expect((await f.tasks.runs(task.id, 10)).runs).toEqual([]);

    // 在真实被监听目录连续写入多份正常文件，应经安静 1 秒合并为一次 folder_change 运行。
    for (let i = 1; i <= 5; i += 1) {
      await writeFile(path.join(f.inbox, `order-${i}.csv`), `row,${i}\n`);
    }

    await vi.waitFor(
      async () => {
        const { runs } = await f.tasks.runs(task.id, 10);
        expect(runs).toHaveLength(1);
        expect(runs[0].status).toBe('completed');
      },
      { timeout: 6_000 },
    );

    const { runs } = await f.tasks.runs(task.id, 10);
    expect(runs[0]).toMatchObject({
      trigger: 'folder_change',
      status: 'completed',
      command_result: { kind: 'exited', exit_code: 0 },
    });
    expect(runs[0].planned_local).toBeUndefined();
    expect(runs[0].planned_at % 60_000).not.toBe(0);

    // 回调只做唤醒，绝不向脚本传入任何被监听文件名或路径。
    const lines = (await readFile(f.outputFile, 'utf8')).trim().split('\n');
    expect(lines).toEqual([JSON.stringify(['--batch', '华东'])]);

    // 目录触发不占日历分钟，原每 5 分钟定时计划保持不变。
    const shown = await f.tasks.show(task.id, 'project');
    expect(shown).toMatchObject({ ok: true, task: { next_run_at: START + 300_000, watch_status: 'watching' } });
  }, 15_000);
});

describe('folder watch coalescing, rate limiting, priority and lifecycle', () => {
  it('enforces 1s quiet window, 5s maxWait ceiling, 60s min interval and at-most-one pending recheck while busy', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let finishCurrent: (() => void) | undefined;
    let holdExecution = false;
    const executions: Array<{ runId: string; at: number }> = [];

    const f = await createWatchFixture({
      async execute({ runId }) {
        executions.push({ runId, at: f.getNow() });
        if (holdExecution) {
          await new Promise<void>(resolve => {
            finishCurrent = resolve;
          });
        }
        return { kind: 'exited', exit_code: 0 };
      },
    });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    const task = await f.createWatchedTask();
    const [handle] = f.fakeWatch.activeHandles();
    expect(handle).toBeDefined();

    // 1) 持续写入（每 400ms 一次）不会无限重置安静期，必须在 5 秒上限内触发且只运行一次。
    handle.emitChange();
    expect((await f.tasks.show(task.id, 'project'))).toMatchObject({ ok: true, task: { watch_status: 'pending' } });
    for (let step = 0; step < 12; step += 1) {
      f.advanceNow(400);
      await vi.advanceTimersByTimeAsync(400);
      if (step < 11) handle.emitChange();
    }
    f.advanceNow(200);
    await vi.advanceTimersByTimeAsync(200);
    await f.tasks.tick();
    expect(executions).toHaveLength(1);
    const firstAt = executions[0].at;

    // 2) 距离上次目录额外运行不足 60 秒时保持 pending，满 60 秒后仅额外运行一次。
    f.advanceNow(10_000);
    handle.emitChange();
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(executions).toHaveLength(1);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ ok: true, task: { watch_status: 'pending' } });

    f.advanceNow(48_000);
    await vi.advanceTimersByTimeAsync(48_000);
    expect(executions).toHaveLength(1);

    holdExecution = true;
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    expect(executions).toHaveLength(2);
    expect(executions[1].at - firstAt).toBeGreaterThanOrEqual(60_000);

    // 3) 运行忙时连续多次目录变化只保留至多一个待查，结束后等待 60 秒最小间隔只补跑一次。
    for (let i = 0; i < 4; i += 1) {
      handle.emitChange();
      f.advanceNow(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(executions).toHaveLength(2);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ ok: true, task: { watch_status: 'pending' } });

    holdExecution = false;
    finishCurrent?.();
    await f.tasks.tick();
    expect(executions).toHaveLength(2);

    f.advanceNow(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await f.tasks.tick();
    expect(executions).toHaveLength(3);
    expect(await f.tasks.show(task.id, 'project')).toMatchObject({ ok: true, task: { watch_status: 'watching' } });
  });

  it('shares one watcher per directory, releases timers/subscriptions on pause/rebind/failure/delete/stop, and respects omit/external/dev rules', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let exitCode = 0;
    const ran: string[] = [];

    const f = await createWatchFixture({
      async execute({ taskId }) {
        ran.push(taskId);
        return { kind: 'exited', exit_code: exitCode };
      },
    });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    const taskA = await f.createWatchedTask({ name: 'A' });
    const taskB = await f.createWatchedTask({ name: 'B' });
    // 同目录共用一份观察句柄。
    expect(f.fakeWatch.handles).toHaveLength(1);
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);

    // 旧请求省略 watch_folder 时不擦除已有配置。
    const renamed = await f.tasks.update({ task_id: taskA.id, expected_revision: taskA.revision, name: 'A-重命名' });
    expect(renamed).toMatchObject({ ok: true, task: { watch_folder: true, watch_status: 'watching' } });
    expect(f.fakeWatch.handles).toHaveLength(1);

    // 暂停 A 释放其待触发计时器并屏蔽旧回调，同时保留共享目录句柄给 B。
    f.fakeWatch.handles[0].emitChange();
    await f.tasks.setEnabled(taskA.id, false);
    expect(await f.tasks.show(taskA.id, 'project')).toMatchObject({ ok: true, task: { watch_status: 'inactive' } });
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    expect(ran).toEqual([taskB.id]);

    // 改绑 B 的 cwd 到另一子目录：旧目录释放、仅打开新目录，旧句柄回调失效。
    const oldHandle = f.fakeWatch.handles[0];
    const rebound = await f.tasks.update({
      task_id: taskB.id,
      expected_revision: taskB.revision,
      command: { ...taskB.command!, cwd: 'inbox-alt' },
    });
    expect(rebound).toMatchObject({ ok: true, task: { watch_status: 'watching' } });
    expect(oldHandle.closed).toBe(true);
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);
    expect(f.fakeWatch.activeHandles()[0].directory).toBe(f.inboxAlt);

    // 连续失败 3 次自动暂停时立即释放订阅与计时器。
    exitCode = 2;
    for (let i = 1; i <= 3; i += 1) {
      await f.tasks.runNow(taskB.id);
      await f.tasks.tick();
    }
    expect(await f.tasks.show(taskB.id, 'project')).toMatchObject({
      ok: true,
      task: { state: 'paused_after_failures', watch_status: 'inactive' },
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    // 外部调用方开启 watch_folder 沿用 changesTaskWork：进入 awaiting_enable 且不监听。
    const taskC = await f.createWatchedTask({ name: 'C', watch_folder: false });
    expect(taskC).toMatchObject({ watch_folder: false, watch_status: 'off' });
    const outside = { conversationId: 'conv', rootRunId: 'root', permission: 'standard', external: true } as const;
    const extEnabled = await f.tasks.update(
      { task_id: taskC.id, expected_revision: taskC.revision, watch_folder: true },
      outside,
    );
    expect(extEnabled).toMatchObject({
      ok: true,
      task: { enabled: false, state: 'awaiting_enable', watch_folder: true, watch_status: 'inactive' },
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    // 用户启用后激活监听；删除任务与宿主停止均立即释放。
    await f.tasks.setEnabled(taskC.id, true);
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);
    const deleteHandle = f.fakeWatch.activeHandles()[0];
    deleteHandle.emitChange();
    await f.tasks.delete({ task_id: taskC.id, stop_running: true });
    expect(deleteHandle.closed).toBe(true);
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    // 宿主停止释放计时器与订阅。
    await f.tasks.setEnabled(taskA.id, true);
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);
    const stopHandle = f.fakeWatch.activeHandles()[0];
    stopHandle.emitChange();
    await f.tasks.lifecycle.stop();
    expect(stopHandle.closed).toBe(true);
    f.advanceNow(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ran.filter(id => id === taskA.id)).toEqual([]);

    // 开发态关闭定时调度时绝不建立目录监听。
    const devWatch = createFakeFolderWatchPort();
    const devOwner = f.openOwner(false, devWatch.port);
    devOwner.lifecycle.start();
    await devOwner.tick();
    expect(await devOwner.show(taskA.id, 'project')).toMatchObject({
      ok: true,
      task: { watch_folder: true, watch_status: 'inactive' },
    });
    expect(devWatch.handles).toEqual([]);
  });

  it('prioritizes approval, manual and scheduled runs over folder_change, never clobbers same-task queue, and clears queued folder runs on restart', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const releases = new Map<string, () => void>();
    const started: Array<{ taskId: string; trigger: string }> = [];

    const f = await createWatchFixture({
      async execute({ taskId, runId, requestApproval, permission, signal }) {
        if (permission === 'read_only') {
          const ok = await requestApproval('standard');
          if (signal.aborted) return { kind: 'interrupted' };
          if (!ok) return { kind: 'approval_rejected' };
        }
        const run = f.store.readRuns(taskId, 20).find(item => item.id === runId);
        started.push({ taskId, trigger: run?.trigger ?? 'unknown' });
        await new Promise<void>(resolve => {
          releases.set(taskId, resolve);
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return signal.aborted ? { kind: 'interrupted' } : { kind: 'exited', exit_code: 0 };
      },
    });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    const blocker = await f.createWatchedTask({ name: 'blocker', watch_folder: false, schedule: { kind: 'cron', expression: '0 * * * *' } });
    const sameTask = await f.createWatchedTask({ name: 'same', schedule: { kind: 'cron', expression: '0 * * * *' } });
    const schedTask = await f.createWatchedTask({ name: 'sched', watch_folder: false, schedule: { kind: 'cron', expression: '*/5 * * * *' } });
    const manualTask = await f.createWatchedTask({ name: 'manual', watch_folder: false, schedule: { kind: 'cron', expression: '0 * * * *' } });
    const approvalTask = await f.createWatchedTask({
      name: 'approval',
      watch_folder: false,
      permission_level: 'read_only',
      schedule: { kind: 'cron', expression: '0 * * * *' },
    });
    const folderOnlyTask = await f.createWatchedTask({ name: 'folder-only', schedule: { kind: 'cron', expression: '0 * * * *' } });

    // 先让审批任务进入 awaiting_approval（不占名额），再让 blocker 占住唯一名额。
    await f.tasks.runNow(approvalTask.id);
    await f.tasks.tick();
    const [waitingApproval] = f.store.readRuns(approvalTask.id, 1);
    expect(waitingApproval.approval_pending).toBe(1);

    await f.tasks.runNow(blocker.id);
    await f.tasks.tick();
    expect(started).toEqual([{ taskId: blocker.id, trigger: 'manual' }]);

    // 同任务已有手动排队时，目录变化绝不冲掉该手动运行，只记录待查。
    await f.tasks.runNow(sameTask.id);
    f.fakeWatch.activeHandles()[0].emitChange();
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    const samePending = f.store.pendingRuns().filter(run => run.task_id === sameTask.id);
    expect(samePending).toHaveLength(1);
    expect(samePending[0].trigger).toBe('manual');

    // folderOnlyTask 队列里排入 folder_change，随后依次到来 schedule、manual 与审批放行。
    // 推进到 5 分钟整点让 schedTask 到点排队。
    f.setNow(START + 300_000);
    await f.tasks.tick();
    await f.tasks.runNow(manualTask.id);
    await f.tasks.controlCommand({ task_id: approvalTask.id, run_id: waitingApproval.id, action: 'allow_once' });

    // 确认 folderOnlyTask 此时也进入 queued（目录变化）。
    expect(f.store.pendingRuns().some(run => run.task_id === folderOnlyTask.id && run.trigger === 'folder_change')).toBe(true);

    // 逐个释放名额，验证真实派发顺序：审批 > 手动 > 到点 > 目录变化。
    const releaseAndTick = async (taskId: string) => {
      releases.get(taskId)?.();
      releases.delete(taskId);
      await f.tasks.tick();
      await f.tasks.tick();
    };
    await releaseAndTick(blocker.id);
    await releaseAndTick(approvalTask.id);
    await releaseAndTick(manualTask.id);
    await releaseAndTick(sameTask.id);
    await releaseAndTick(schedTask.id);
    await releaseAndTick(folderOnlyTask.id);
    // sameTask 忙时留下的至多一次待查，在手动与到点运行结束后才会派发。
    await releaseAndTick(sameTask.id);

    const order = started.slice(1).map(item => `${item.taskId}:${item.trigger}`);
    expect(order).toEqual([
      `${approvalTask.id}:manual`,
      `${manualTask.id}:manual`,
      `${sameTask.id}:manual`,
      `${schedTask.id}:schedule`,
      `${folderOnlyTask.id}:folder_change`,
      `${sameTask.id}:folder_change`,
    ]);

    // 同一任务已有目录排队时，手动运行直接取代它并优先执行。
    await f.tasks.runNow(blocker.id);
    await f.tasks.tick();
    f.advanceNow(60_000);
    f.fakeWatch.activeHandles()[0].emitChange();
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    expect(f.store.pendingRuns().some(r => r.task_id === folderOnlyTask.id && r.trigger === 'folder_change')).toBe(true);
    await f.tasks.runNow(folderOnlyTask.id);
    expect(f.store.readRuns(folderOnlyTask.id, 2)).toMatchObject([
      { trigger: 'manual', status: 'queued' },
      { trigger: 'folder_change', status: 'superseded' },
    ]);
    await releaseAndTick(blocker.id);
    await releaseAndTick(folderOnlyTask.id);
    await releaseAndTick(sameTask.id);

    // 目录变化在整分钟时刻不占用日历分钟，原整点计划照常执行。
    const calendarTask = await f.createWatchedTask({
      name: 'calendar',
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
    });
    f.setNow(START + 600_000);
    f.fakeWatch.activeHandles()[0].emitChange();
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    // 放行可能伴随同一共享目录唤醒的运行，确保 calendarTask 完成 folder_change 与整点 schedule。
    for (let step = 0; step < 6; step += 1) {
      for (const taskId of [...releases.keys()]) {
        await releaseAndTick(taskId);
      }
    }
    const calTriggers = f.store.readRuns(calendarTask.id, 10).map(r => r.trigger);
    expect(calTriggers).toContain('folder_change');
    expect(calTriggers).toContain('schedule');

    // 重启前遗留的未执行 queued folder_change 请求在重启后被清除，不补跑也不执行。
    f.store.writeRun({
      id: 'stale-folder-queued',
      task_id: folderOnlyTask.id,
      planned_at: START + 610_001,
      planned_local: null,
      time_zone: 'UTC',
      trigger: 'folder_change',
      status: 'queued',
      reason: null,
      skipped_count: 1,
      conversation_id: null,
      run_id: null,
      permission_level: 'standard',
      permission_raised_from: null,
      model_config_id: null,
      schedule_generation: 0,
      started_at: null,
      ended_at: null,
      unread_since_at: null,
      viewed_at: null,
      approval_notified_at: null,
      approval_pending: 0,
    });
    await f.tasks.lifecycle.stop();
    const restarted = f.openOwner();
    restarted.lifecycle.start();
    await restarted.tick();
    expect(f.store.readRunAt(folderOnlyTask.id, START + 610_001)).toBeUndefined();
    expect(f.store.readRuns(folderOnlyTask.id, 10).some(r => r.trigger === 'catch_up')).toBe(false);
  });

  it('re-verifies before admission, drops queued folder runs and withdraws watch with reason on symlink swap, project rebind or permission reduction', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let releaseBlocker: (() => void) | undefined;
    const ran: string[] = [];

    const f = await createWatchFixture({
      async execute({ taskId }) {
        ran.push(taskId);
        if (releaseBlocker === undefined && ran.length === 1) {
          await new Promise<void>(resolve => {
            releaseBlocker = resolve;
          });
        }
        return { kind: 'exited', exit_code: 0 };
      },
    });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    const blocker = await f.createWatchedTask({ name: 'blocker', watch_folder: false });
    const watched = await f.createWatchedTask({ name: 'watched' });
    expect(watched.watch_status).toBe('watching');

    // 占满名额，让 watched 的 folder_change 请求先排队。
    await f.tasks.runNow(blocker.id);
    await f.tasks.tick();
    f.fakeWatch.activeHandles()[0].emitChange();
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    expect(f.store.pendingRuns().some(r => r.task_id === watched.id && r.trigger === 'folder_change')).toBe(true);

    // 名额仍被占用时换掉任务参数，新命令不能消费旧脚本的唤醒。
    if (!watched.command) throw new Error('Expected a local command');
    const updated = await f.tasks.update({
      task_id: watched.id,
      expected_revision: watched.revision,
      command: { ...watched.command, args: ['--batch', '华南'] },
    });
    expect(updated.ok).toBe(true);
    expect(f.store.pendingRuns().some(r => r.task_id === watched.id)).toBe(false);
    f.fakeWatch.activeHandles()[0].emitChange();
    f.advanceNow(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await f.tasks.tick();
    expect(f.store.pendingRuns().some(r => r.task_id === watched.id && r.trigger === 'folder_change')).toBe(true);

    // 在排队等待名额期间把原目录替换为软链：真正抢占执行前再校验必须拒绝执行并撤下监听。
    const moved = path.join(f.projectRoot, 'inbox-moved');
    await rename(f.inbox, moved);
    await symlink(moved, f.inbox);

    releaseBlocker?.();
    await f.tasks.tick();
    await f.tasks.tick();

    expect(ran).toEqual([blocker.id]);
    expect(f.store.readRuns(watched.id, 10)).toEqual([]);
    expect(await f.tasks.show(watched.id, 'project')).toMatchObject({
      ok: true,
      task: {
        watch_folder: true,
        watch_status: 'unavailable',
        watch_reason: expect.stringMatching(/subdirectory/u),
      },
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    // 恢复真实目录后恢复监听，再验证全局权限收紧立即撤下。
    await rm(f.inbox);
    await rename(moved, f.inbox);
    await f.tasks.refreshWatches('project');
    expect(await f.tasks.show(watched.id, 'project')).toMatchObject({
      ok: true,
      task: { watch_status: 'watching' },
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);

    expect(f.tasks.reducePermissions('read_only')).toBeGreaterThanOrEqual(1);
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);
    expect(await f.tasks.show(watched.id, 'project')).toMatchObject({
      ok: true,
      task: {
        watch_status: 'unavailable',
        watch_reason: expect.stringMatching(/standard/u),
      },
    });

    // 恢复标准权限后，若项目解绑本地文件夹，下次刷新立即撤下并给出原因。
    const refreshed = await f.tasks.show(watched.id, 'project');
    if (!refreshed.ok) throw new Error(refreshed.message);
    await f.tasks.update({
      task_id: watched.id,
      expected_revision: refreshed.task.revision,
      permission_level: 'standard',
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(1);
    f.rebindProjectFolder(undefined);
    await f.tasks.refreshWatches('project');
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);
    expect(await f.tasks.show(watched.id, 'project')).toMatchObject({
      ok: true,
      task: {
        watch_status: 'unavailable',
        watch_reason: 'project_folder_required',
      },
    });
  });

  it('keeps original schedule intact when watch_folder is ineligible, withdraws on watcher error, and rejects watch_folder on Agent tasks', async () => {
    const ran: string[] = [];
    const f = await createWatchFixture({
      async execute({ taskId }) {
        ran.push(taskId);
        return { kind: 'exited', exit_code: 0 };
      },
    });
    f.tasks.lifecycle.start();
    await f.tasks.tick();

    // 一次性脚本开启 watch_folder 时标记 unavailable 且不建监听，但原定一次计划照常到点运行。
    const oneShot = await f.createWatchedTask({
      name: 'one-shot',
      schedule: { kind: 'once', date: '2026-11-01', time: '00:05' },
      watch_folder: true,
    });
    expect(oneShot).toMatchObject({
      watch_folder: true,
      watch_status: 'unavailable',
      watch_reason: expect.stringMatching(/recurring/u),
      next_run_at: START + 300_000,
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    f.setNow(START + 300_000);
    await f.tasks.tick();
    await f.tasks.tick();
    expect(ran).toEqual([oneShot.id]);

    // 底层观察句柄报错时立即撤下监听并给出原因，不出现死循环重建。
    const watched = await f.createWatchedTask({ name: 'error-case' });
    expect(watched.watch_status).toBe('watching');
    expect(f.fakeWatch.handles).toHaveLength(1);
    await rm(f.inbox, { recursive: true, force: true });
    f.fakeWatch.handles[0].emitError(new Error('ENOENT'));
    expect(f.fakeWatch.handles[0].closed).toBe(true);
    expect(f.fakeWatch.handles).toHaveLength(1);
    expect(await f.tasks.show(watched.id, 'project')).toMatchObject({
      ok: true,
      task: {
        watch_folder: true,
        watch_status: 'unavailable',
        watch_reason: expect.stringMatching(/unavailable/u),
      },
    });
    expect(f.fakeWatch.activeHandles()).toHaveLength(0);

    // Agent 任务禁止通过 update 开启 watch_folder。
    const agentRes = await f.tasks.create({
      project_id: 'project',
      name: 'Agent',
      prompt: 'Summarize.',
      agent: 'default',
      model_config_id: null,
      schedule: { kind: 'hourly', every_hours: 1, minute: 0 },
      missed_policy: 'run_latest',
      permission_level: 'standard',
    });
    if (!agentRes.ok) throw new Error(agentRes.message);
    expect(agentRes.task.watch_folder).toBeUndefined();
    expect(agentRes.task.watch_status).toBeUndefined();
    expect(
      await f.tasks.update({
        task_id: agentRes.task.id,
        expected_revision: agentRes.task.revision,
        watch_folder: true,
      }),
    ).toMatchObject({ ok: false, code: 'invalid_execution' });
  });
});
