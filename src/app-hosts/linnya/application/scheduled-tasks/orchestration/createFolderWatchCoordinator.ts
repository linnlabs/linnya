import {
  DEFAULT_FOLDER_WATCH_TIMINGS,
  type FolderWatchTimings,
  type ScheduledCommandWatchEligibility,
  type TaskWatchSnapshot,
} from '../definitions/folderWatch';
import type { ScheduledTaskPorts } from '../definitions/scheduledTaskRuntime';
import type { ScheduledRunRecord, ScheduledTaskRecord } from '../definitions/scheduledTaskStore';
import {
  checkStaticFolderWatchEligibility,
  remainingFolderWatchCooldownMs,
  resolveInactiveWatchReason,
  shouldAcceptFolderChangeRun,
} from '../functions/folderWatchRules';
import { createScheduleTimeZone } from '../functions/scheduleTime';
import { allocateNonCalendarPlannedAt, createScheduledRun } from '../functions/scheduledRunRules';
import { createSharedDirectoryWatcher } from './createSharedDirectoryWatcher';

const WATCH_PORT_UNAVAILABLE = 'Folder watching is unavailable in this host runtime.';
const WATCH_OBSERVE_FAILED = 'Folder watching stopped because the watched directory could not be observed.';

interface TaskWatchEntry {
  generation: number;
  directory?: string;
  unsubscribe?: () => void;
  quietTimer?: ReturnType<typeof setTimeout>;
  maxWaitTimer?: ReturnType<typeof setTimeout>;
  cooldownTimer?: ReturnType<typeof setTimeout>;
  pendingRecheck: boolean;
  dispatchScheduled: boolean;
  lastFolderRunAt: number | null;
  snapshot: TaskWatchSnapshot;
}

function sameSnapshot(left: TaskWatchSnapshot | undefined, right: TaskWatchSnapshot | undefined): boolean {
  return left?.status === right?.status && left?.reason === right?.reason;
}

function isPendingEntry(entry: TaskWatchEntry): boolean {
  return entry.pendingRecheck || entry.quietTimer !== undefined || entry.maxWaitTimer !== undefined;
}

/**
 * 协调周期脚本的目录监听生命周期、1s/5s 合并、60s 最小间隔、忙时至多一次待查与执行前再校验。
 * 不自建独立调度后台，所有入队与抢占均回到原调度器的串行区与条件抢占通道。
 */
export function createFolderWatchCoordinator(input: {
  readonly ports: ScheduledTaskPorts;
  readonly isAccepting: () => boolean;
  readonly isClockAnomalous: () => boolean;
  readonly serialize: <T>(operation: () => T | Promise<T>) => Promise<T>;
  readonly enqueueFolderChange: (task: ScheduledTaskRecord, run: ScheduledRunRecord) => boolean;
  readonly removeQueuedFolderRuns: (taskId: string) => boolean;
  readonly drain: () => Promise<void>;
}) {
  const { ports } = input;
  const timings: FolderWatchTimings = {
    ...DEFAULT_FOLDER_WATCH_TIMINGS,
    ...ports.folderWatchTimings,
  };
  const sharedWatcher = ports.folderWatch ? createSharedDirectoryWatcher(ports.folderWatch) : undefined;
  const entries = new Map<string, TaskWatchEntry>();
  let lifecycleGeneration = 0;

  function ensureEntry(taskId: string): TaskWatchEntry {
    let entry = entries.get(taskId);
    if (!entry) {
      entry = {
        generation: 0,
        pendingRecheck: false,
        dispatchScheduled: false,
        lastFolderRunAt: null,
        snapshot: { status: 'off' },
      };
      entries.set(taskId, entry);
    }
    return entry;
  }

  function clearTimers(entry: TaskWatchEntry): void {
    clearTimeout(entry.quietTimer);
    clearTimeout(entry.maxWaitTimer);
    clearTimeout(entry.cooldownTimer);
    entry.quietTimer = undefined;
    entry.maxWaitTimer = undefined;
    entry.cooldownTimer = undefined;
  }

  /** 立刻释放该任务的底层订阅与全部计时器，并递增代际让在途异步回调失效。 */
  function detach(entry: TaskWatchEntry): void {
    entry.generation += 1;
    clearTimers(entry);
    entry.pendingRecheck = false;
    entry.dispatchScheduled = false;
    const unsubscribe = entry.unsubscribe;
    entry.unsubscribe = undefined;
    entry.directory = undefined;
    unsubscribe?.();
  }

  function setSnapshot(entry: TaskWatchEntry, next: TaskWatchSnapshot): boolean {
    if (sameSnapshot(entry.snapshot, next)) return false;
    entry.snapshot = next;
    return true;
  }

  function resolveLastFolderRunAt(taskId: string, entry: TaskWatchEntry): number | null {
    const stored = ports.store.lastFolderRunAt(taskId);
    if (stored === null) return entry.lastFolderRunAt;
    if (entry.lastFolderRunAt === null) return stored;
    return Math.max(stored, entry.lastFolderRunAt);
  }

  async function evaluateEligibility(task: ScheduledTaskRecord): Promise<ScheduledCommandWatchEligibility> {
    const staticReason = checkStaticFolderWatchEligibility(task);
    if (staticReason !== null) return { eligible: false, reason: staticReason };
    if (!task.command) return { eligible: false, reason: 'Folder watching is only available for local command tasks.' };
    if (!sharedWatcher || !ports.command?.checkWatchEligibility) {
      return { eligible: false, reason: WATCH_PORT_UNAVAILABLE };
    }
    return ports.command.checkWatchEligibility({
      projectId: task.project_id,
      command: task.command,
      permission: task.permission_level,
    });
  }

  function scheduleCooldown(taskId: string, lifeGen: number, generation: number, waitMs: number): void {
    const entry = entries.get(taskId);
    if (!entry || lifeGen !== lifecycleGeneration || entry.generation !== generation) return;
    clearTimeout(entry.cooldownTimer);
    entry.cooldownTimer = setTimeout(() => {
      const current = entries.get(taskId);
      if (!current || !input.isAccepting() || lifeGen !== lifecycleGeneration || current.generation !== generation) {
        return;
      }
      current.cooldownTimer = undefined;
      requestDispatch(taskId, lifeGen, generation);
    }, waitMs);
    entry.cooldownTimer.unref();
  }

  function requestDispatch(taskId: string, lifeGen: number, generation: number): void {
    const entry = entries.get(taskId);
    if (!entry || !input.isAccepting() || lifeGen !== lifecycleGeneration || entry.generation !== generation) return;
    if (entry.dispatchScheduled) return;
    entry.dispatchScheduled = true;

    void input.serialize(async () => {
      const current = entries.get(taskId);
      if (!current || lifeGen !== lifecycleGeneration || current.generation !== generation) return;
      current.dispatchScheduled = false;
      if (!input.isAccepting() || !current.pendingRecheck) return;
      // 新的写入突发仍在安静合并窗口内时，等当前安静/最长窗口收尾后再派发。
      if (current.quietTimer !== undefined) return;

      const task = ports.store.read(taskId);
      if (!task || task.deleted_at !== null || !task.watch_folder || !task.command) {
        detach(current);
        entries.delete(taskId);
        ports.publish();
        return;
      }

      const inactiveReason = resolveInactiveWatchReason({
        schedulerEnabled: ports.schedulerEnabled,
        started: input.isAccepting(),
        clockAnomalous: input.isClockAnomalous(),
        task,
      });
      if (inactiveReason !== null) {
        detach(current);
        if (setSnapshot(current, { status: 'inactive', reason: inactiveReason })) ports.publish();
        return;
      }

      // 忙时至多保留一个待查标记，绝不冲掉同一任务已排队或正在执行的运行。
      if (!shouldAcceptFolderChangeRun(ports.store.pendingRuns(), taskId)) {
        if (setSnapshot(current, { status: 'pending' })) ports.publish();
        return;
      }

      const waitMs = remainingFolderWatchCooldownMs(
        ports.now(),
        resolveLastFolderRunAt(taskId, current),
        timings.minIntervalMs,
      );
      if (waitMs > 0) {
        scheduleCooldown(taskId, lifeGen, generation, waitMs);
        if (setSnapshot(current, { status: 'pending' })) ports.publish();
        return;
      }

      // 真正入队前再次校验资格与风险，目录/脚本/项目改绑或软链替换会在此立即撤下监听。
      const eligibility = await evaluateEligibility(task);
      if (!input.isAccepting() || lifeGen !== lifecycleGeneration || current.generation !== generation) return;
      if (!eligibility.eligible) {
        detach(current);
        input.removeQueuedFolderRuns(taskId);
        setSnapshot(current, { status: 'unavailable', reason: eligibility.reason });
        ports.publish();
        return;
      }
      if (current.directory !== eligibility.directory) {
        await syncTask(taskId);
        ports.publish();
        return;
      }

      current.pendingRecheck = false;
      clearTimeout(current.cooldownTimer);
      current.cooldownTimer = undefined;

      const plannedAt = allocateNonCalendarPlannedAt(ports.now(), at => Boolean(ports.store.readRunAt(task.id, at)));
      const candidate = createScheduledRun(task, plannedAt, 'folder_change', createScheduleTimeZone(ports.timezone()));
      if (!input.enqueueFolderChange(task, candidate)) {
        current.pendingRecheck = true;
        if (setSnapshot(current, { status: 'pending' })) ports.publish();
        return;
      }

      setSnapshot(current, { status: isPendingEntry(current) ? 'pending' : 'watching' });
      await input.drain();
      if (lifeGen === lifecycleGeneration && current.generation === generation) {
        setSnapshot(current, { status: isPendingEntry(current) ? 'pending' : 'watching' });
      }
      ports.publish();
    }).catch(error => ports.logError(`Scheduled task folder watch dispatch failed (${taskId})`, error));
  }

  function handleWake(taskId: string, lifeGen: number, generation: number): void {
    const entry = entries.get(taskId);
    if (!entry || !input.isAccepting() || lifeGen !== lifecycleGeneration || entry.generation !== generation) return;

    const flush = () => {
      const current = entries.get(taskId);
      if (!current || !input.isAccepting() || lifeGen !== lifecycleGeneration || current.generation !== generation) {
        return;
      }
      clearTimeout(current.quietTimer);
      clearTimeout(current.maxWaitTimer);
      current.quietTimer = undefined;
      current.maxWaitTimer = undefined;
      current.pendingRecheck = true;
      requestDispatch(taskId, lifeGen, generation);
    };

    clearTimeout(entry.quietTimer);
    entry.quietTimer = setTimeout(flush, timings.quietMs);
    entry.quietTimer.unref();
    if (!entry.maxWaitTimer) {
      entry.maxWaitTimer = setTimeout(flush, timings.maxWaitMs);
      entry.maxWaitTimer.unref();
    }

    if (setSnapshot(entry, { status: 'pending' })) ports.publish();
  }

  function handleWatcherError(taskId: string, lifeGen: number, generation: number): void {
    const entry = entries.get(taskId);
    if (!entry || lifeGen !== lifecycleGeneration || entry.generation !== generation) return;
    detach(entry);
    const errorGen = entry.generation;
    setSnapshot(entry, { status: 'unavailable', reason: WATCH_OBSERVE_FAILED });
    ports.publish();

    // 仅补充更具体的不可用原因（如目录被删、项目解绑或被替换为软链），不在错误回调里自动重订避免死循环。
    void input.serialize(async () => {
      const current = entries.get(taskId);
      if (!current || lifeGen !== lifecycleGeneration || current.generation !== errorGen) return;
      const task = ports.store.read(taskId);
      if (!task || task.deleted_at !== null || !task.watch_folder || !task.command) return;
      const eligibility = await evaluateEligibility(task);
      if (lifeGen !== lifecycleGeneration || current.generation !== errorGen) return;
      if (!eligibility.eligible && setSnapshot(current, { status: 'unavailable', reason: eligibility.reason })) {
        ports.publish();
      }
    }).catch(error => ports.logError(`Scheduled task folder watch error probe failed (${taskId})`, error));
  }

  async function syncTask(taskId: string): Promise<boolean> {
    const task = ports.store.read(taskId);
    if (!task || task.deleted_at !== null || !task.command || !task.watch_folder) {
      const existing = entries.get(taskId);
      if (!existing) return false;
      detach(existing);
      entries.delete(taskId);
      return true;
    }

    const entry = ensureEntry(taskId);
    const inactiveReason = resolveInactiveWatchReason({
      schedulerEnabled: ports.schedulerEnabled,
      started: input.isAccepting(),
      clockAnomalous: input.isClockAnomalous(),
      task,
    });
    if (inactiveReason !== null) {
      const hadWatch = entry.unsubscribe !== undefined || isPendingEntry(entry) || entry.cooldownTimer !== undefined;
      if (hadWatch) detach(entry);
      return setSnapshot(entry, { status: 'inactive', reason: inactiveReason }) || hadWatch;
    }

    const startLifeGen = lifecycleGeneration;
    const startGen = entry.generation;
    const eligibility = await evaluateEligibility(task);
    if (startLifeGen !== lifecycleGeneration || entry.generation !== startGen) return false;

    if (!eligibility.eligible) {
      const hadWatch = entry.unsubscribe !== undefined || isPendingEntry(entry) || entry.cooldownTimer !== undefined;
      if (hadWatch) detach(entry);
      const removedQueued = input.removeQueuedFolderRuns(taskId);
      const changed = setSnapshot(entry, { status: 'unavailable', reason: eligibility.reason });
      return changed || hadWatch || removedQueued;
    }

    if (entry.unsubscribe && entry.directory === eligibility.directory) {
      const changed = setSnapshot(entry, { status: isPendingEntry(entry) ? 'pending' : 'watching' });
      // 时钟推进（或 tick 检查）后若 60 秒最小间隔已满足且任务空闲，立刻消费待查标记。
      if (
        entry.pendingRecheck
        && entry.quietTimer === undefined
        && shouldAcceptFolderChangeRun(ports.store.pendingRuns(), taskId)
        && remainingFolderWatchCooldownMs(ports.now(), resolveLastFolderRunAt(taskId, entry), timings.minIntervalMs) === 0
      ) {
        clearTimeout(entry.cooldownTimer);
        entry.cooldownTimer = undefined;
        requestDispatch(taskId, lifecycleGeneration, entry.generation);
      }
      return changed;
    }

    // 首次订阅或工作目录改绑：先撤下旧订阅与旧计时器，再为新目录建立观察。
    detach(entry);
    const subLifeGen = lifecycleGeneration;
    const subGen = entry.generation;
    if (!sharedWatcher) {
      return setSnapshot(entry, { status: 'unavailable', reason: WATCH_PORT_UNAVAILABLE });
    }
    const subscribed = sharedWatcher.subscribe(eligibility.directory, {
      onWake: () => handleWake(taskId, subLifeGen, subGen),
      onError: () => handleWatcherError(taskId, subLifeGen, subGen),
    });
    if (!subscribed.ok) {
      ports.logError(`Failed to watch folder for scheduled task ${taskId}`, subscribed.error);
      return setSnapshot(entry, { status: 'unavailable', reason: WATCH_OBSERVE_FAILED });
    }
    entry.directory = eligibility.directory;
    entry.unsubscribe = subscribed.unsubscribe;
    return setSnapshot(entry, { status: 'watching' });
  }

  async function syncAll(projectId?: string): Promise<boolean> {
    const tasks = ports.store.list(projectId);
    const activeIds = new Set(tasks.map(task => task.id));
    let changed = false;

    if (projectId === undefined) {
      for (const [taskId, entry] of [...entries]) {
        if (!activeIds.has(taskId)) {
          detach(entry);
          entries.delete(taskId);
          changed = true;
        }
      }
    }

    for (const task of tasks) {
      if (await syncTask(task.id)) changed = true;
    }
    return changed;
  }

  /**
   * 排队中的 `folder_change` 在真正抢占并启动脚本前再核对一次资格；
   * 若排队期间目录被删、换软链、项目改绑或配置失效，则直接撤下监听并取消该未执行请求。
   */
  async function verifyBeforeAdmit(task: ScheduledTaskRecord): Promise<boolean> {
    const inactiveReason = resolveInactiveWatchReason({
      schedulerEnabled: ports.schedulerEnabled,
      started: input.isAccepting(),
      clockAnomalous: input.isClockAnomalous(),
      task,
    });
    if (!task.watch_folder || !task.command || inactiveReason !== null) {
      releaseTask(task.id, task.watch_folder && inactiveReason ? { status: 'inactive', reason: inactiveReason } : undefined);
      return false;
    }
    const startLifeGen = lifecycleGeneration;
    const entry = ensureEntry(task.id);
    const startGen = entry.generation;
    const eligibility = await evaluateEligibility(task);
    const latest = ports.store.read(task.id);
    if (
      !input.isAccepting()
      || startLifeGen !== lifecycleGeneration
      || !latest
      || latest.deleted_at !== null
      || !latest.enabled
      || !latest.watch_folder
      || !latest.command
    ) {
      return false;
    }
    if (!eligibility.eligible) {
      if (entry.generation === startGen || entry.unsubscribe !== undefined) detach(entry);
      setSnapshot(entry, { status: 'unavailable', reason: eligibility.reason });
      ports.publish();
      return false;
    }
    return true;
  }

  function releaseTask(taskId: string, nextSnapshot?: TaskWatchSnapshot): void {
    const entry = entries.get(taskId);
    if (!entry) {
      if (nextSnapshot) {
        ensureEntry(taskId).snapshot = nextSnapshot;
      }
      return;
    }
    detach(entry);
    if (nextSnapshot) {
      entry.snapshot = nextSnapshot;
    } else {
      entries.delete(taskId);
    }
  }

  /** 权限全局收紧等同步场景下立即撤下已静态失效的监听，不等下一次异步巡检。 */
  function invalidateIneligibleWatches(): boolean {
    let changed = false;
    for (const task of ports.store.list()) {
      if (!task.watch_folder || !task.command) continue;
      const staticReason = checkStaticFolderWatchEligibility(task);
      if (staticReason !== null) {
        const entry = ensureEntry(task.id);
        const hadWatch = entry.unsubscribe !== undefined || isPendingEntry(entry) || entry.cooldownTimer !== undefined;
        if (hadWatch) detach(entry);
        const removed = input.removeQueuedFolderRuns(task.id);
        if (setSnapshot(entry, { status: 'unavailable', reason: staticReason }) || hadWatch || removed) {
          changed = true;
        }
      }
    }
    return changed;
  }

  function onTaskIdle(taskId: string): void {
    const entry = entries.get(taskId);
    if (!entry || !input.isAccepting() || !entry.unsubscribe) return;
    if (!entry.pendingRecheck || entry.quietTimer !== undefined) return;
    requestDispatch(taskId, lifecycleGeneration, entry.generation);
  }

  function markFolderRunAdmitted(taskId: string, startedAt: number): void {
    const entry = entries.get(taskId);
    if (entry) entry.lastFolderRunAt = startedAt;
  }

  function stopAll(): void {
    lifecycleGeneration += 1;
    for (const entry of entries.values()) {
      entry.generation += 1;
      clearTimers(entry);
      entry.pendingRecheck = false;
      entry.dispatchScheduled = false;
      entry.unsubscribe = undefined;
      entry.directory = undefined;
      entry.snapshot = {
        status: 'inactive',
        reason: 'Folder watching is inactive until the scheduler starts.',
      };
    }
    sharedWatcher?.closeAll();
  }

  return {
    syncTask,
    syncAll,
    verifyBeforeAdmit,
    releaseTask,
    invalidateIneligibleWatches,
    onTaskIdle,
    markFolderRunAdmitted,
    stopAll,
    readSnapshot: (taskId: string): TaskWatchSnapshot | undefined => entries.get(taskId)?.snapshot,
    activeDirectoryCount: () => sharedWatcher?.activeDirectoryCount() ?? 0,
  };
}
