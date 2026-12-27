import {
  SCHEDULED_TASK_FAILURE_PAUSE_COUNT, SCHEDULED_TASK_MISSED_TOLERANCE_MS, SCHEDULED_TASK_UNVIEWED_PAUSE_MS,
  type ScheduledCommandControl, type ScheduledTaskNotification, type ScheduledTaskRunReason,
} from '@app/schemas/scheduled-tasks';
import type { ScheduledExecutionFact, ScheduledTaskPorts, ScheduledTaskSchedulerLifecycle } from '../definitions/scheduledTaskRuntime';
import type { ScheduledRunRecord, ScheduledTaskRecord } from '../definitions/scheduledTaskStore';
import { resolveInactiveWatchReason, shouldAcceptFolderChangeRun } from '../functions/folderWatchRules';
import { MINUTE_MS, createScheduleTimeZone, type ScheduleTimeZone } from '../functions/scheduleTime';
import { elapsedSince, readScheduledClock } from '../functions/scheduledClock';
import { createFolderWatchCoordinator } from './createFolderWatchCoordinator';
import { createScheduledCommandRuns } from './createScheduledCommandRuns';
import { planScheduledOccurrences } from '../functions/scheduledRunRules';
import { isTaskAgentAvailable, resolveScheduledTaskModel } from '../functions/scheduledAgent';

export function createScheduledTaskScheduler(ports: ScheduledTaskPorts) {
  const { store, execution } = ports;
  const commands = createScheduledCommandRuns(ports, poke);
  let accepting = false;
  let alarm: ReturnType<typeof setTimeout> | undefined;
  let previousCheck: { now: number; timezone: string; offset: number; anomalous: boolean } | undefined;
  let startupAdmissions: ScheduledRunRecord[] | undefined;
  let startupQueuedFolderRuns: ScheduledRunRecord[] | undefined;
  const ownedAdmissions = new Set<string>();
  // 应用退出时的暂停与用户手动暂停落下同一个原因，运行事实里分不出来，只能在暂停前记下是哪几次。
  const pausingForAppExit = new Set<string>();
  let work: Promise<unknown> = Promise.resolve();
  let pendingPoke = false;
  const approvalsWaitingForSlot = new Map<string, Array<() => void>>();

  const folderWatch = createFolderWatchCoordinator({
    ports,
    isAccepting: () => accepting,
    isClockAnomalous: () => Boolean(readScheduledClock(ports).anomaly),
    serialize,
    enqueueFolderChange,
    removeQueuedFolderRuns,
    drain,
  });

  function serialize<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = work.then(operation);
    // 失败交还具体请求或分钟检查；后续写入仍按原顺序继续。
    work = result.then(() => undefined, () => undefined);
    return result;
  }

  function notify(event: ScheduledTaskNotification): void {
    void ports.notify(event).catch(error => ports.logError(`Scheduled task notification unavailable (${event.kind})`, error));
  }

  function finish(run: ScheduledRunRecord, status: 'completed' | 'failed' | 'interrupted', reason: ScheduledTaskRunReason | null): boolean {
    const { now, anomaly } = readScheduledClock(ports);
    const commandResult = commands.release(run.id);
    // 用户停止和退出应用也要看真实收尾结果。未确认树已空时，不能继续自动派发同一脚本。
    const cleanupFailed = commandResult?.kind === 'cleanup_failed';
    const treeUnconfirmed = cleanupFailed && !commandResult.tree_empty;
    const outcome = cleanupFailed ? 'failed' : anomaly && status === 'failed' ? 'interrupted' : status;
    ownedAdmissions.delete(run.id);
    pausingForAppExit.delete(run.id);
    approvalsWaitingForSlot.delete(run.id);
    const result = store.transaction(() => {
      if (store.readRunAt(run.task_id, run.planned_at)?.status !== 'admitted') return undefined;
      const task = store.read(run.task_id);
      if (!task) return undefined;
      if (task.deleted_at !== null) {
        store.removeRun(run.id);
        return { task, autoPause: false };
      }
      const failures = anomaly ? task.consecutive_failures : outcome === 'failed' ? task.consecutive_failures + 1
        : outcome === 'completed' ? 0 : task.consecutive_failures;
      // 一次性任务被“用掉”：到点（或补跑）的那次运行结束，或任意一次运行完成。
      // 计划时间之前的手动试跑失败或被中断不算，任务到点仍要运行；与时钟恢复时只看已完成运行的规则一致。
      const oneShot = !anomaly && task.enabled
        && task.schedule.kind === 'once' && run.schedule_generation === task.schedule_generation
        && (outcome === 'completed' || (run.trigger !== 'manual' && run.trigger !== 'folder_change'));
      const autoPause = (treeUnconfirmed || (outcome === 'failed' && failures >= SCHEDULED_TASK_FAILURE_PAUSE_COUNT)) && task.enabled && !oneShot;
      store.writeRun({ ...run, status: outcome, reason, ended_at: now, approval_pending: 0,
        ...(commandResult && { command_result: commandResult }),
        unread_since_at: run.conversation_id && outcome === 'completed' && !anomaly ? now : null });
      const nextTask = oneShot || autoPause
        ? { ...task, consecutive_failures: failures, enabled: false, paused_reason: oneShot ? 'one_shot_done' as const : 'failures' as const, revision: task.revision + 1, updated_at: now }
        : { ...task, consecutive_failures: failures };
      store.write(nextTask);
      return { task: nextTask, autoPause, oneShot };
    });
    if (!result) return false;
    const { task, autoPause, oneShot } = result;
    if (task.deleted_at !== null) {
      folderWatch.releaseTask(task.id);
    } else if (autoPause || oneShot) {
      // 失败自动暂停或一次性结束时立即撤下目录订阅与计时器，不再接受旧回调。
      const inactiveReason = task.watch_folder
        ? resolveInactiveWatchReason({ schedulerEnabled: ports.schedulerEnabled, started: accepting, clockAnomalous: Boolean(anomaly), task })
        : null;
      folderWatch.releaseTask(task.id, task.watch_folder ? { status: 'inactive', ...(inactiveReason ? { reason: inactiveReason } : {}) } : undefined);
    } else {
      folderWatch.onTaskIdle(task.id);
    }
    if (treeUnconfirmed) discardAutomaticQueue(task.id);
    ports.publish();
    if (task.deleted_at !== null) return true;
    if (run.conversation_id && outcome !== 'interrupted' && ports.measureStorage) {
      void ports.measureStorage(task.project_id, run.conversation_id).then(ports.publish)
        .catch(error => ports.logError(`Failed to measure scheduled conversation ${run.conversation_id}`, error));
    }
    if (outcome === 'completed' && run.conversation_id) notify({ kind: 'completed', task_id: task.id, task_name: task.name, conversation_id: run.conversation_id });
    // 用户自己拒绝的运行不用再提示；记录、连续失败和自动暂停照旧。
    if (outcome === 'failed' && reason && commandResult?.kind !== 'approval_rejected') {
      notify({ kind: 'failed', task_id: task.id, task_name: task.name, conversation_id: run.conversation_id, reason,
        ...(commandResult && { command_result: commandResult }) });
    }
    if (autoPause) notify({ kind: 'auto_paused', task_id: task.id, task_name: task.name, cause: 'failures' });
    return true;
  }

  async function readFacts(runs: readonly ScheduledRunRecord[]): Promise<ReadonlyMap<string, ScheduledExecutionFact>> {
    const conversations = runs.filter(run => run.conversation_id !== null);
    const facts = new Map(conversations.length ? await execution.read(conversations) : []);
    for (const run of runs) {
      const command = commands.fact(run.id);
      if (command) facts.set(run.id, command);
    }
    for (const [id, fact] of facts) {
      if (fact.state === 'running' && approvalsWaitingForSlot.has(id)) facts.set(id, { ...fact, state: 'awaiting_approval' });
    }
    return facts;
  }

  async function reconcile(): Promise<ReadonlyMap<string, ScheduledExecutionFact>> {
    const runs = store.pendingRuns().filter(run => run.status === 'admitted');
    if (runs.length === 0) return new Map();
    const facts = await readFacts(runs);
    for (const run of runs) {
      const fact = facts.get(run.id);
      if (!ownedAdmissions.has(run.id)) continue;
      if (fact?.state === 'completed') finish(run, 'completed', null);
      else if (fact?.state === 'failed') finish(run, 'failed', 'run_failed');
      else if (fact?.state === 'missing') finish(run, 'interrupted', 'app_quit');
      else if (fact?.state === 'interrupted') finish(run, 'interrupted', pausingForAppExit.has(run.id) ? 'app_quit' : 'stopped_by_user');
      else if (fact) {
        const waiting = fact.state === 'awaiting_approval';
        const approval_pending: ScheduledRunRecord['approval_pending'] = waiting ? 1 : 0;
        // 对话审批由 conversation-attention 通知；这里只发送无对话的命令审批。
        if (waiting && fact.pendingCommand && run.approval_notified_at === null) {
          const task = store.read(run.task_id);
          if (!task || task.deleted_at !== null) continue;
          // 等批准的本地命令还没有启动，不算在运行。
          store.writeRun({ ...run, approval_pending, approval_notified_at: ports.now(), ...(fact.pendingCommand && { started_at: null }) });
          notify({ kind: 'awaiting_approval', task_id: task.id, task_name: task.name, conversation_id: run.conversation_id });
        } else if (approval_pending !== run.approval_pending) {
          store.writeRun({ ...run, approval_pending });
        }
      }
    }
    return facts;
  }

  async function recoverAdmissions(runs: ScheduledRunRecord[]): Promise<void> {
    const facts = await readFacts(runs);
    for (const run of runs) {
      const fact = facts.get(run.id);
      if (fact?.state === 'completed') finish(run, 'completed', null);
      else if (fact?.state === 'failed') finish(run, 'failed', 'run_failed');
      else {
        // 启动时当前 Flow 尚未接纳定时运行。上个进程的工具调用和审批承诺无法继续。
        const interrupted = finish(run, 'interrupted', 'app_quit');
        const task = store.read(run.task_id);
        if (interrupted && (fact?.state === 'awaiting_approval' || run.approval_pending === 1)
          && task?.deleted_at === null) {
          notify({ kind: 'awaiting_approval', interrupted: true, task_id: task.id,
            task_name: task.name, conversation_id: run.conversation_id });
        }
      }
    }
  }

  /** 目录变化专用入队：严禁沿用原 enqueue 冲掉同任务已排队的手动、到点或既有目录请求。 */
  function enqueueFolderChange(task: ScheduledTaskRecord, candidate: ScheduledRunRecord): boolean {
    return store.transaction(() => {
      if (!shouldAcceptFolderChangeRun(store.pendingRuns(), task.id)) return false;
      return store.writeRun(candidate);
    });
  }

  function removeQueuedFolderRuns(taskId: string): boolean {
    return store.transaction(() => {
      let removed = false;
      for (const run of store.pendingRuns()) {
        if (run.task_id === taskId && run.status === 'queued' && run.trigger === 'folder_change') {
          store.removeRun(run.id);
          removed = true;
        }
      }
      return removed;
    });
  }

  function enqueue(task: ScheduledTaskRecord, candidate: ScheduledRunRecord): boolean {
    return store.transaction(() => {
      if (!store.writeRun(candidate)) return false;
      if (candidate.status === 'queued') {
        for (const queued of store.pendingRuns()) {
          if (queued.task_id === task.id && queued.id !== candidate.id && queued.status === 'queued') {
            store.writeRun({ ...queued, status: 'superseded', ended_at: ports.now() });
          }
        }
      }
      return true;
    });
  }

  async function drain(): Promise<void> {
    while (accepting) {
      const facts = await reconcile();
      const pending = store.pendingRuns();
      const running = pending.filter(run => run.status === 'admitted'
        && (facts.get(run.id)?.state === 'running' || facts.get(run.id)?.state === 'missing')).length;
      if (!accepting || running >= ports.settings.read().max_concurrent_runs) return;
      const waiting = pending.find(run => approvalsWaitingForSlot.has(run.id) && facts.get(run.id)?.state === 'awaiting_approval');
      if (waiting) {
        const deliver = approvalsWaitingForSlot.get(waiting.id) ?? [];
        approvalsWaitingForSlot.delete(waiting.id);
        // 本地命令到这时才启动：运行时间从现在算起，并记下这一次实际使用的档位。
        const approval = commands.approval(waiting.id);
        if (approval) {
          store.writeRun({ ...waiting, approval_pending: 0, started_at: ports.now(), permission_level: approval.permission,
            permission_raised_from: approval.permission === waiting.permission_level ? null : waiting.permission_level });
        }
        for (const resume of deliver) resume();
        continue;
      }
      const calendarEnabled = ports.schedulerEnabled && !readScheduledClock(ports).anomaly;
      const queued = pending.find(run => run.status === 'queued'
        && (run.trigger === 'manual' || (calendarEnabled && (run.trigger === 'folder_change' || run.planned_at <= ports.now())))
        && !pending.some(other => other.status === 'admitted' && other.task_id === run.task_id));
      if (!queued) return;
      const task = store.read(queued.task_id);
      if (!task || task.deleted_at !== null) throw new Error(`Queued run ${queued.id} has no active task`);
      if (queued.trigger === 'folder_change') {
        const eligible = await folderWatch.verifyBeforeAdmit(task);
        if (!accepting) return;
        if (!eligible) {
          store.removeRun(queued.id);
          ports.publish();
          continue;
        }
      }
      const modelId = task.command ? null : resolveScheduledTaskModel(ports, task);
      let admitted = { ...queued, status: 'admitted' as const, permission_level: task.permission_level,
        model_config_id: modelId, started_at: ports.now() };
      if (!store.claimRun(admitted)) continue;
      ownedAdmissions.add(admitted.id);
      if (admitted.trigger === 'folder_change' && admitted.started_at !== null) {
        folderWatch.markFolderRunAdmitted(task.id, admitted.started_at);
      }
      if (task.command) {
        commands.start(task, task.command, admitted.id);
        ports.publish();
        continue;
      }
      if (!isTaskAgentAvailable(ports, task.agent)) {
        finish({ ...admitted, started_at: null }, 'failed', 'agent_unavailable');
        continue;
      }
      if (modelId === null || !ports.modelAvailable(modelId)) {
        finish({ ...admitted, started_at: null }, 'failed', 'model_unavailable');
        continue;
      }
      try {
        const runId = await execution.start(task, admitted, modelId, conversationId => {
          admitted = { ...admitted, conversation_id: conversationId };
          store.writeRun(admitted);
        });
        store.writeRun({ ...admitted, run_id: runId });
        ports.publish();
      } catch (error) {
        ports.logError(`Failed to start scheduled task ${task.id}`, error);
        finish(admitted, 'failed', 'run_failed');
      }
    }
  }

  function checkSchedule(now: number, timezone: ScheduleTimeZone, offset: number, facts: ReadonlyMap<string, ScheduledExecutionFact>,
    options: { startup: boolean; wake: boolean; rollback: boolean; publish: boolean }): void {
    const notifications: ScheduledTaskNotification[] = [];
    let catchUpCount = 0;
    let changed = options.publish;
    store.transaction(() => {
      changed = store.clampFutureClockMarks(now) || changed;
      changed = store.anchorUnreadCompletions(now) || changed;
      const pending = store.pendingRuns();
      for (const task of store.list()) {
        // 用户 Agent 删除后不产生计划，也不推进检查时刻；恢复后按任务自己的补跑设置追上停用期间的时刻。
        if (task.enabled && !isTaskAgentAvailable(ports, task.agent)) continue;
        // 用旧检查时刻重读偏移。正常 DST 边界只触发刷新，时区或历史规则变化才重新定基准。
        const zoneChanged = task.checked_timezone !== timezone.name
          || task.checked_timezone_offset !== timezone.offsetAt(task.checked_through_at);
        const rebasing = options.rollback || zoneChanged || task.checked_through_at - now > SCHEDULED_TASK_MISSED_TOLERANCE_MS;
        if (rebasing) {
          if (zoneChanged) discardAutomaticQueue(task.id, 'superseded');
          store.writeCheck(task.id, now, timezone.name, offset);
          changed = true;
          continue;
        }
        if (!task.enabled) continue;
        // 可信时钟下也要结算已有历史：异常时钟期间的完成，或旧版本漏结算的计划跳过。
        if (task.schedule.kind === 'once' && store.hasConsumedOneShot(task.id, task.schedule_generation)) {
          store.write({ ...task, enabled: false, paused_reason: 'one_shot_done', revision: task.revision + 1, updated_at: now });
          discardAutomaticQueue(task.id);
          changed = true;
          continue;
        }
        const firstUnread = store.firstUnreadAt(task.id);
        if (firstUnread !== null && elapsedSince(now, Math.max(firstUnread, task.last_viewed_at ?? 0, task.unviewed_since_at)) >= SCHEDULED_TASK_UNVIEWED_PAUSE_MS) {
          store.write({ ...task, enabled: false, paused_reason: 'unviewed', revision: task.revision + 1, updated_at: now });
          discardAutomaticQueue(task.id);
          notifications.push({ kind: 'auto_paused', task_id: task.id, task_name: task.name, cause: 'unviewed' });
          changed = true;
          continue;
        }
        const active = pending.find(run => run.task_id === task.id && run.status === 'admitted');
        const queuedAtStartup = options.startup ? pending.find(run => run.task_id === task.id && run.status === 'queued'
          && run.trigger !== 'manual' && run.trigger !== 'folder_change' && run.planned_at <= now) : undefined;
        const activeState = active ? facts.get(active.id)?.state : undefined;
        // 检查时刻每分钟推进；落后说明停用过（Agent 被删除后又恢复），错过的和休眠唤醒一样按补跑设置处理。
        const wake = options.wake || elapsedSince(now, task.checked_through_at) > SCHEDULED_TASK_MISSED_TOLERANCE_MS;
        const candidates = planScheduledOccurrences({ task, now, timezone, queuedAtStartup, wake,
          activeState: active && (!activeState || activeState === 'missing') ? 'running' : activeState,
          existing: time => store.readRunAt(task.id, time), hasLocalOccurrence: local => store.hasLocalOccurrence(task.id, local) });
        for (const candidate of candidates) {
          if (enqueue(task, candidate)) {
            changed = true;
            if (candidate.status === 'queued' && candidate.trigger === 'catch_up') catchUpCount++;
            // 跳过记录已消耗唯一的计划时刻。占用该时刻的手动运行仍按自己的结果收尾。
            if (task.schedule.kind === 'once' && candidate.status === 'skipped') {
              store.write({ ...task, enabled: false, paused_reason: 'one_shot_done', revision: task.revision + 1, updated_at: now });
            }
          }
        }
        if (now > task.checked_through_at) {
          store.writeCheck(task.id, now, timezone.name, offset);
        }
      }
    });
    for (const event of notifications) notify(event);
    if (catchUpCount > 1) notify({ kind: 'catch_up', task_count: catchUpCount });
    if (changed) ports.publish();
  }

  function discardQueue(taskId: string, status: 'skipped' | 'superseded', automaticOnly = false): void {
    for (const run of store.pendingRuns()) {
      if (run.task_id === taskId && run.status === 'queued' && !(automaticOnly && run.trigger === 'manual')) {
        if (run.trigger === 'folder_change' && status === 'skipped') {
          store.removeRun(run.id);
        } else {
          store.writeRun({ ...run, status, reason: null, ended_at: ports.now() });
        }
      }
    }
  }

  function discardAutomaticQueue(taskId: string, status: 'skipped' | 'superseded' = 'skipped'): void {
    discardQueue(taskId, status, true);
  }

  function scheduleNextCheck(): void {
    clearTimeout(alarm);
    if (!accepting || !ports.schedulerEnabled) return;
    alarm = setTimeout(() => { void tick().catch(error => ports.logError('Scheduled task minute check failed', error)).finally(scheduleNextCheck); },
      MINUTE_MS - ((ports.now() % MINUTE_MS + MINUTE_MS) % MINUTE_MS));
    alarm.unref();
  }

  function tick(before?: () => void): Promise<void> {
    return serialize(async () => {
      if (!accepting) return;
      before?.();
      const { now, anomaly } = readScheduledClock(ports);
      const startup = previousCheck === undefined || previousCheck.anomalous;
      const wake = startup || (previousCheck !== undefined && elapsedSince(now, previousCheck.now) > SCHEDULED_TASK_MISSED_TOLERANCE_MS);
      const rollback = !startup && previousCheck !== undefined && previousCheck.now - now > SCHEDULED_TASK_MISSED_TOLERANCE_MS;
      if (startupQueuedFolderRuns !== undefined) {
        // 重启后清掉未执行的目录变化排队请求，避免误当作重启补跑或占去新周期名额。
        const staleFolderRuns = startupQueuedFolderRuns;
        startupQueuedFolderRuns = undefined;
        if (staleFolderRuns.length > 0) {
          store.transaction(() => {
            for (const run of staleFolderRuns) {
              if (store.readRunAt(run.task_id, run.planned_at)?.status === 'queued') store.removeRun(run.id);
            }
          });
        }
      }
      if (startupAdmissions !== undefined) {
        await recoverAdmissions(startupAdmissions);
        startupAdmissions = undefined;
      }
      const facts = await reconcile();
      if (!accepting) return;
      await ports.refreshTimezone?.();
      if (!accepting) return;
      const timezone = createScheduleTimeZone(ports.timezone());
      const offset = timezone.offsetAt(now);
      const zoneChanged = previousCheck !== undefined && previousCheck.timezone !== timezone.name;
      const publish = previousCheck !== undefined && (zoneChanged || previousCheck.offset !== offset || previousCheck.anomalous !== Boolean(anomaly));
      if (ports.schedulerEnabled && !anomaly) {
        checkSchedule(now, timezone, offset, facts, { startup, wake, rollback, publish });
      } else if (publish || (startup && anomaly)) ports.publish();
      previousCheck = { now, timezone: timezone.name, offset, anomalous: Boolean(anomaly) };
      if (await folderWatch.syncAll()) ports.publish();
      if (!accepting) return;
      await drain();
    });
  }

  async function stopRuns(taskId: string | undefined, reason: 'app_quit' | 'task_deleted' | 'project_deleted', pendingCommandsOnly = false): Promise<number> {
    const candidates = store.pendingRuns().filter(run => run.status === 'admitted' && (taskId === undefined ? ownedAdmissions.has(run.id) : run.task_id === taskId));
    const facts = await readFacts(candidates);
    let count = 0;
    for (const run of candidates) {
      if (pendingCommandsOnly && !commands.approval(run.id)) continue;
      const fact = facts.get(run.id);
      if (fact?.state === 'completed' || fact?.state === 'failed') {
        finish(run, fact.state, fact.state === 'failed' ? 'run_failed' : null);
        continue;
      }
      if (await commands.stop(run.id)) count++;
      else if (run.conversation_id && fact?.runId && ['running', 'awaiting_approval', 'awaiting_answer'].includes(fact.state)) {
        await execution.stop(run.conversation_id, fact.runId, reason);
        count++;
      }
      finish(run, 'interrupted', reason);
    }
    return count;
  }

  function controlCommand(input: ScheduledCommandControl): Promise<boolean> {
    return serialize(async () => {
      const run = store.pendingRuns().find(item => item.id === input.run_id && item.task_id === input.task_id);
      if (!run) return false;
      if (input.action === 'stop') {
        if (!await commands.stop(run.id)) return false;
        finish(run, 'interrupted', 'stopped_by_user');
      } else {
        const approval = commands.approval(run.id);
        if (!approval || approvalsWaitingForSlot.has(run.id)) return false;
        // 与对话审批共用名额。拒绝不启动进程，批准则等到有空位才交付。
        if (input.action === 'reject') approval.settle(false);
        else approvalsWaitingForSlot.set(run.id, [() => approval.settle(true)]);
      }
      await drain();
      ports.publish();
      return true;
    });
  }

  const lifecycle: ScheduledTaskSchedulerLifecycle = {
    start() {
      if (accepting) return;
      accepting = true;
      previousCheck = undefined;
      const pendingAtStartup = store.pendingRuns();
      startupAdmissions = pendingAtStartup.filter(run => run.status === 'admitted');
      startupQueuedFolderRuns = pendingAtStartup.filter(run => run.status === 'queued' && run.trigger === 'folder_change');
      void tick().catch(error => ports.logError('Scheduled task startup check failed', error)).finally(scheduleNextCheck);
    },
    stop() {
      accepting = false;
      clearTimeout(alarm);
      folderWatch.stopAll();
      return serialize(async () => { await stopRuns(undefined, 'app_quit'); });
    },
    expectAppExitPause() {
      for (const id of ownedAdmissions) pausingForAppExit.add(id);
    },
    async activeCount() {
      const facts = await readFacts(store.pendingRuns().filter(run => run.status === 'admitted'));
      return [...facts.values()].filter(fact => ['running', 'awaiting_approval', 'awaiting_answer'].includes(fact.state)).length;
    },
  };
  function poke(): void {
    if (!accepting || pendingPoke) return;
    pendingPoke = true;
    void serialize(async () => {
      pendingPoke = false;
      if (!accepting || store.pendingRuns().length === 0) return;
      await drain();
      ports.publish();
    }).catch(error => ports.logError('Scheduled task activity refresh failed', error));
  }

  return {
    lifecycle, serialize, controlCommand, tick, stopRuns, notify, discardAutomaticQueue, discardQueue, enqueue, drain, poke, readFacts,
    removeQueuedFolderRuns,
    syncWatches: (projectId?: string) => folderWatch.syncAll(projectId),
    syncTaskWatch: (taskId: string) => folderWatch.syncTask(taskId),
    releaseTaskWatch: (taskId: string) => folderWatch.releaseTask(taskId),
    invalidateIneligibleWatches: () => folderWatch.invalidateIneligibleWatches(),
    watchSnapshot: (taskId: string) => folderWatch.readSnapshot(taskId),
    recheck: (before: () => void) => tick(before).finally(scheduleNextCheck),
    deferApproval(conversationId: string, deliver: () => void): boolean {
      const run = store.readRunForConversation(conversationId);
      if (!run || run.status !== 'admitted') return false;
      const waiting = approvalsWaitingForSlot.get(run.id);
      if (waiting) waiting.push(deliver);
      else approvalsWaitingForSlot.set(run.id, [deliver]);
      poke();
      return true;
    },
  };
}
