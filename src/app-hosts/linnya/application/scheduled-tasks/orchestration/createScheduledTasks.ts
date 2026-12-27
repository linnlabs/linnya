import { randomUUID } from 'node:crypto';
import { compareCommandPermissionLevels, type CommandPermissionLevel } from '@app/schemas';
import type {
  ConversationRunScheduledTasks, ConversationRunScheduledTasksRequest, ScheduledTaskCreateRequest,
  ScheduledTaskDeleteRequest, ScheduledTaskDeleteResult, ScheduledTaskMutationResult, ScheduledTaskPreviewScheduleResult,
  ScheduledTaskRunDaysRange, ScheduledTaskRunsResult, ScheduledTaskSchedule, ScheduledTaskSettings, ScheduledTaskSettingsSetRequest, ScheduledTasksListResult, ScheduledTaskUpdateRequest,
} from '@app/schemas/scheduled-tasks';
import { ScheduledTaskPermissionError } from '../definitions/scheduledTaskPermissionError';
import type { ScheduledTaskPorts } from '../definitions/scheduledTaskRuntime';
import type { ScheduledTaskRecord, TaskChangeActor } from '../definitions/scheduledTaskStore';
import { projectScheduledRun, projectScheduledTask } from '../functions/projectScheduledTask';
import { compileSchedule, createScheduleTimeZone, previewSchedule, scheduledRunDays } from '../functions/scheduleTime';
import { readScheduledClock } from '../functions/scheduledClock';
import { allocateNonCalendarPlannedAt, createScheduledRun, skipReasonForActiveRun } from '../functions/scheduledRunRules';
import { isTaskAgentAvailable, resolveScheduledTaskModel } from '../functions/scheduledAgent';
import { assertPermissionWithinActor, changesTaskWork } from '../functions/taskChangeActor';
import { createScheduledTaskScheduler } from './createScheduledTaskScheduler';

const MISSING = { ok: false, code: 'task_not_found', message: 'Scheduled task not found.' } as const;
const INVALID_EXECUTION = { ok: false, code: 'invalid_execution', message: 'Choose an available command or Agent when creating the task. Its type cannot change.' } as const;
const INVALID_MODEL = { ok: false, code: 'model_unavailable', message: 'The selected model is unavailable.' } as const;
const INVALID_AGENT = { ok: false, code: 'agent_unavailable', message: 'The selected Agent is unavailable.' } as const;
const ONLY_USER_ENABLES = 'user_only: Only the user can turn a task on, under Scheduled tasks (定时任务) in Linnya. Tell them it is ready, then stop.';
const NOT_ENABLED_YET = 'user_only: This task cannot start before the user turns it on, because a caller outside Linnya set it up. Ask them to turn it on under Scheduled tasks (定时任务) in Linnya, then stop.';

export function createScheduledTasks(ports: ScheduledTaskPorts) {
  const { store } = ports;
  const scheduler = createScheduledTaskScheduler(ports);
  const calendar = () => {
    const clock = readScheduledClock(ports);
    return { ...clock, clockAnomalous: Boolean(clock.anomaly), timezone: createScheduleTimeZone(ports.timezone()) };
  };
  const checkPoint = () => {
    const { now, anomaly, trustedReference, timezone } = calendar();
    const reference = anomaly ? trustedReference : now;
    return { checked_through_at: reference, latest_checked_at: reference, checked_timezone: timezone.name, checked_timezone_offset: timezone.offsetAt(reference) };
  };
  const visible = (id: string, projectId?: string): ScheduledTaskRecord | undefined => {
    const task = store.read(id);
    return task && task.deleted_at === null && (projectId === undefined || task.project_id === projectId) ? task : undefined;
  };
  const live = async () => {
    const pending = store.pendingRuns();
    const facts = await scheduler.readFacts(pending.filter(run => run.status === 'admitted'));
    return { pending, facts };
  };
  const mutation = async (id: string): Promise<ScheduledTaskMutationResult> => {
    const { pending, facts } = await live();
    const task = visible(id);
    return task ? { ok: true, task: projectScheduledTask(ports, task, pending, facts, calendar(), scheduler.watchSnapshot(id)) } : MISSING;
  };
  const preview = (schedule: ScheduledTaskSchedule, runDaysIn?: ScheduledTaskRunDaysRange, execution: 'agent' | 'command' = 'agent'): ScheduledTaskPreviewScheduleResult => {
    const { now, timezone, clockAnomalous } = calendar();
    const result = previewSchedule(schedule, now, timezone.name, clockAnomalous, execution);
    return result.ok && runDaysIn
      ? { ...result, run_days: scheduledRunDays(schedule, runDaysIn, now, timezone.name) }
      : result;
  };

  function save(task: ScheduledTaskRecord, actor?: TaskChangeActor, action: 'created' | 'updated' = 'updated'): void {
    store.transaction(() => {
      store.write(task);
      if (actor) store.recordChange(task, actor, action);
    });
    ports.publish();
  }

  return {
    lifecycle: scheduler.lifecycle,
    tick: scheduler.tick,
    recheck: scheduler.recheck,
    poke: scheduler.poke,
    deferApproval: scheduler.deferApproval,
    controlCommand: scheduler.controlCommand,
    preview,
    timeZone: ports.timezone,
    /** 到点会不会自动开始；开发环境默认不会，电脑时钟异常时也不会。 */
    timerRunning: () => ports.schedulerEnabled && !readScheduledClock(ports).anomaly,
    scriptFolder: async (projectId: string) => ports.command?.scriptFolder(projectId),
    refreshWatches: (projectId?: string) => scheduler.serialize(async () => {
      if (await scheduler.syncWatches(projectId)) ports.publish();
    }),
    async list(projectId?: string): Promise<ScheduledTasksListResult> {
      const watchChanged = await scheduler.serialize(() => scheduler.syncWatches(projectId));
      if (watchChanged) ports.publish();
      const { pending, facts } = await live();
      const current = calendar();
      const tasks = store.list(projectId).map(task =>
        projectScheduledTask(ports, task, pending, facts, current, scheduler.watchSnapshot(task.id)),
      );
      // 等用户启用的没有下次运行时间，不提前就会沉到最后。
      tasks.sort((a, b) => a.project_id.localeCompare(b.project_id)
        || Number(b.state === 'awaiting_enable') - Number(a.state === 'awaiting_enable')
        || (a.next_run_at ?? Infinity) - (b.next_run_at ?? Infinity) || a.id.localeCompare(b.id));
      return { tasks, settings: ports.settings.read(), scheduler_enabled: ports.schedulerEnabled,
        ...(current.anomaly ? { clock_anomaly: current.anomaly } : {}),
        running_count: [...facts.values()].filter(fact => fact.state === 'running').length };
    },
    show: (id: string, projectId: string): Promise<ScheduledTaskMutationResult> => scheduler.serialize(async () => {
      if (!visible(id, projectId)) return MISSING;
      if (await scheduler.syncTaskWatch(id)) ports.publish();
      return mutation(id);
    }),
    async runs(taskId: string, limit: number, before?: number): Promise<ScheduledTaskRunsResult> {
      const { facts } = await live();
      const page = store.readRuns(taskId, limit + 1, before);
      if (!visible(taskId)) return { runs: [], has_more: false };
      return { runs: page.slice(0, limit).map(run => projectScheduledRun(run, facts.get(run.id), ports.usage(run))), has_more: page.length > limit };
    },
    create(input: ScheduledTaskCreateRequest, actor?: TaskChangeActor): Promise<ScheduledTaskMutationResult> {
      return scheduler.serialize(async () => {
        assertPermissionWithinActor(input.permission_level, actor);
        if (!ports.projectExists(input.project_id)) return { ok: false, code: 'project_not_found', message: 'Project not found.' };
        if ('agent' in input && !isTaskAgentAvailable(ports, input.agent)) return INVALID_AGENT;
        const validation = preview(input.schedule, undefined, 'command' in input ? 'command' : 'agent');
        if (!validation.ok) return { ok: false, code: 'invalid_schedule', message: validation.message };
        if ('model_config_id' in input && input.model_config_id !== null && !ports.modelAvailable(input.model_config_id)) return INVALID_MODEL;
        if ('command' in input) {
          const bound = await ports.command?.bind(input.project_id, input.command);
          if (!bound) return INVALID_EXECUTION;
          if (!bound.ok) return bound;
          input = { ...input, command: bound.command };
        }
        const now = ports.now();
        const id = randomUUID();
        const external = actor?.external === true;
        const watch_folder = 'command' in input ? input.watch_folder === true : false;
        // 旧任务的三列不可空，命令不需要模型或对话。
        save({ prompt: '', agent: 'default', model_config_id: null, ...input, watch_folder, id, clock: compileSchedule(input.schedule),
          enabled: !external, paused_reason: external ? 'user' : null, awaiting_user_enable: external,
          consecutive_failures: 0, last_viewed_at: null, unviewed_since_at: now, ...checkPoint(),
          schedule_generation: 0, created_by_kind: actor ? 'agent' : 'user', created_conversation_id: actor?.conversationId ?? null,
          created_run_id: actor?.rootRunId ?? null, updated_run_id: null, revision: 0, created_at: now, updated_at: now, deleted_at: null }, actor, 'created');
        await scheduler.syncTaskWatch(id);
        if (external) scheduler.notify({ kind: 'awaiting_enable', task_id: id, task_name: input.name });
        return mutation(id);
      });
    },
    update({ task_id, expected_revision, ...fields }: ScheduledTaskUpdateRequest, actor?: TaskChangeActor, projectId?: string): Promise<ScheduledTaskMutationResult> {
      return scheduler.serialize(async () => {
        const task = visible(task_id, projectId);
        if (!task) return MISSING;
        assertPermissionWithinActor(fields.permission_level ?? task.permission_level, actor);
        if (task.revision !== expected_revision) return { ok: false, code: 'revision_conflict', message: 'Scheduled task changed. Refresh it and try again.' };
        const now = ports.now();
        if (task.command
          ? fields.prompt !== undefined || fields.agent !== undefined || fields.model_config_id !== undefined
          : fields.command !== undefined || fields.watch_folder !== undefined) return INVALID_EXECUTION;
        // 命令没变就不重新核对：脚本暂时不在时，仍然可以改名称和时间。
        if (fields.command && changesTaskWork(task, { command: fields.command })) {
          const bound = await ports.command?.bind(task.project_id, fields.command);
          if (!bound) return INVALID_EXECUTION;
          if (!bound.ok) return bound;
          fields.command = bound.command;
        }
        if (fields.agent !== undefined && fields.agent !== task.agent && !isTaskAgentAvailable(ports, fields.agent)) return INVALID_AGENT;
        if (fields.model_config_id != null && fields.model_config_id !== task.model_config_id && !ports.modelAvailable(fields.model_config_id)) return INVALID_MODEL;
        // 旧请求省略 watch_folder 时沿用原配置，绝不擦除。
        const watch_folder = fields.watch_folder ?? task.watch_folder;
        const changedSchedule = fields.schedule !== undefined && JSON.stringify(fields.schedule) !== JSON.stringify(task.schedule);
        const changedCommand = fields.command !== undefined && JSON.stringify(fields.command) !== JSON.stringify(task.command);
        const changedPermission = fields.permission_level !== undefined && fields.permission_level !== task.permission_level;
        const changedWatchFolder = watch_folder !== task.watch_folder;
        const schedule = fields.schedule ?? task.schedule;
        if (changedSchedule) {
          const validation = preview(schedule, undefined, task.command ? 'command' : 'agent');
          if (!validation.ok) return { ok: false, code: 'invalid_schedule', message: validation.message };
        }
        const external = actor?.external === true;
        const changedWork = external && changesTaskWork(task, { ...fields, watch_folder });
        // 已结束的一次性任务换了时间才能再启用。外部自己启用不了，不交给用户它就一直停着。
        const wasFinished = task.paused_reason === 'one_shot_done';
        const finished = wasFinished && !changedSchedule;
        const awaiting = task.awaiting_user_enable || changedWork || (external && wasFinished && changedSchedule);
        store.transaction(() => {
          if (changedSchedule) scheduler.discardAutomaticQueue(task.id, 'superseded');
          // 排队的运行到开始时才读任务内容。用户还没看过的新内容，连他先前点的“立即运行”也不能带着跑。
          if (changedWork) scheduler.discardQueue(task.id, 'superseded');
          // 目录唤醒只授权核对变化时的命令。改绑后不能让旧事件启动新程序。
          if (task.watch_folder && (!watch_folder || changedCommand || changedPermission)) {
            scheduler.removeQueuedFolderRuns(task.id);
          }
          save({ ...task, ...fields, watch_folder, schedule, clock: changedSchedule ? compileSchedule(schedule) : task.clock,
            ...(changedSchedule ? checkPoint() : {}),
            enabled: task.enabled && !changedWork,
            paused_reason: !finished && (wasFinished || changedWork) ? 'user' : task.paused_reason,
            awaiting_user_enable: awaiting,
            schedule_generation: task.schedule_generation + Number(changedSchedule),
            updated_at: now, revision: task.revision + 1, updated_run_id: actor?.rootRunId ?? task.updated_run_id }, actor);
        });
        if (changedCommand || changedPermission || changedSchedule || changedWatchFolder || changedWork) {
          scheduler.releaseTaskWatch(task.id);
        }
        await scheduler.syncTaskWatch(task.id);
        const alreadyAsked = task.awaiting_user_enable && !wasFinished;
        if (external && awaiting && !finished && !alreadyAsked) {
          scheduler.notify({ kind: 'awaiting_enable', task_id: task.id, task_name: fields.name ?? task.name });
        }
        return mutation(task.id);
      });
    },
    setEnabled(id: string, enabled: boolean, actor?: TaskChangeActor, projectId?: string): Promise<ScheduledTaskMutationResult> {
      return scheduler.serialize(async () => {
        const task = visible(id, projectId);
        if (!task) return MISSING;
        if (enabled && !isTaskAgentAvailable(ports, task.agent)) return INVALID_AGENT;
        if (task.enabled === enabled) return mutation(id);
        if (enabled && actor?.external) throw new ScheduledTaskPermissionError(ONLY_USER_ENABLES);
        if (enabled) assertPermissionWithinActor(task.permission_level, actor);
        if (enabled && task.schedule.kind === 'once') {
          if (task.paused_reason === 'one_shot_done') return { ok: false, code: 'invalid_schedule', message: 'Choose a new one-time schedule before enabling this task.' };
          const validation = preview(task.schedule, undefined, task.command ? 'command' : 'agent');
          if (!validation.ok) return { ok: false, code: 'invalid_schedule', message: validation.message };
        }
        const now = ports.now();
        store.transaction(() => {
          if (!enabled) scheduler.discardAutomaticQueue(id);
          save({ ...task, enabled, paused_reason: enabled ? null : 'user', awaiting_user_enable: enabled ? false : task.awaiting_user_enable,
            consecutive_failures: enabled ? 0 : task.consecutive_failures, unviewed_since_at: enabled ? now : task.unviewed_since_at,
            ...checkPoint(), updated_at: now, revision: task.revision + 1,
            updated_run_id: actor?.rootRunId ?? task.updated_run_id }, actor);
        });
        if (!enabled) scheduler.releaseTaskWatch(id);
        await scheduler.syncTaskWatch(id);
        return mutation(id);
      });
    },
    runNow(id: string, projectId?: string, actor?: TaskChangeActor): Promise<ScheduledTaskMutationResult> {
      return scheduler.serialize(async () => {
        const task = visible(id, projectId);
        if (!task) return MISSING;
        assertPermissionWithinActor(task.permission_level, actor);
        if (actor?.external && task.awaiting_user_enable) throw new ScheduledTaskPermissionError(NOT_ENABLED_YET);
        if (!isTaskAgentAvailable(ports, task.agent)) return INVALID_AGENT;
        const { pending, facts } = await live();
        const active = pending.find(run => run.task_id === id && run.status === 'admitted');
        const reason = skipReasonForActiveRun(active && facts.get(active.id)?.state);
        const plannedAt = allocateNonCalendarPlannedAt(ports.now(), at => Boolean(store.readRunAt(id, at)));
        const candidate = createScheduledRun(task, plannedAt, 'manual', createScheduleTimeZone(ports.timezone()));
        scheduler.enqueue(task, reason ? { ...candidate, status: 'skipped', reason, ended_at: ports.now() } : candidate);
        await scheduler.drain();
        ports.publish();
        return mutation(id);
      });
    },
    delete({ task_id, stop_running }: ScheduledTaskDeleteRequest): Promise<ScheduledTaskDeleteResult> {
      return scheduler.serialize(async () => {
        const task = visible(task_id);
        if (!task) return MISSING;
        scheduler.releaseTaskWatch(task_id);
        // 尚在等待批准的程序没有启动，任务删除后也没有可用的批准入口。
        const stopped_runs = await scheduler.stopRuns(task_id, 'task_deleted', !stop_running);
        const now = ports.now();
        store.transaction(() => {
          // 历史卡片依赖任务名，保留墓碑；已发出的对话由 Conversation 自己持有。
          store.write({ ...task, prompt: '', command: undefined, watch_folder: false, deleted_at: now, enabled: false, updated_at: now, revision: task.revision + 1 });
          store.clearHistory(task_id);
        });
        ports.publish();
        return { ok: true, stopped_runs };
      });
    },
    withProjectDeletion(projectId: string, deleteProject: (stopScheduledRuns: () => Promise<void>) => Promise<void>): Promise<void> {
      return scheduler.serialize(async () => {
        await deleteProject(async () => {
          for (const task of store.list(projectId)) {
            scheduler.releaseTaskWatch(task.id);
            await scheduler.stopRuns(task.id, 'project_deleted');
          }
        });
        await scheduler.syncWatches();
        ports.publish();
      });
    },
    markViewed(conversationId: string): Promise<void> {
      return scheduler.serialize(() => {
        const run = store.readRunForConversation(conversationId);
        const task = run && visible(run.task_id);
        if (!run || !task) return;
        const { now, anomaly, trustedReference } = readScheduledClock(ports);
      const viewedAt = Math.max(anomaly ? trustedReference : now, task.last_viewed_at ?? 0);
      store.transaction(() => {
        if (run.status === 'completed' && run.viewed_at === null) store.writeRun({ ...run, viewed_at: viewedAt });
        store.write({ ...task, last_viewed_at: viewedAt });
      });
      ports.publish();
      });
    },
    getSettings: ports.settings.read,
    setSettings(settings: ScheduledTaskSettingsSetRequest): Promise<ScheduledTaskSettings> {
      return scheduler.serialize(async () => {
        ports.settings.write(settings);
        await scheduler.drain();
        ports.publish();
        return ports.settings.read();
      });
    },
    async changes({ conversation_id, root_run_ids }: ConversationRunScheduledTasksRequest): Promise<ConversationRunScheduledTasks> {
      const { pending, facts } = await live();
      const current = calendar();
      return { tasks: store.listChanges(conversation_id, root_run_ids).map(({ permission, ...entry }) => {
        const record = visible(entry.task_id);
        const task = record ? projectScheduledTask(ports, record, pending, facts, current, scheduler.watchSnapshot(record.id)) : null;
        return { ...entry, task, above_conversation_permission: task !== null && compareCommandPermissionLevels(task.permission_level, permission) > 0 };
      }) };
    },
    countModels(ids: ReadonlySet<string>): number {
      return store.list().filter(task => {
        if (task.command) return false;
        const modelId = resolveScheduledTaskModel(ports, task);
        return modelId !== null && ids.has(modelId);
      }).length;
    },
    permissionsAbove(level: CommandPermissionLevel) {
      return store.list().filter(task => compareCommandPermissionLevels(task.permission_level, level) > 0)
        .map(task => ({ id: `scheduled-task:${task.id}`, revision: task.revision, createdAt: task.created_at }));
    },
    reducePermissions(level: CommandPermissionLevel): number {
      const now = ports.now();
      let changed = 0;
      store.transaction(() => {
        for (const task of store.list()) {
          if (compareCommandPermissionLevels(task.permission_level, level) > 0) {
            store.write({ ...task, permission_level: level, updated_at: now, revision: task.revision + 1 });
            changed += 1;
          }
        }
      });
      if (changed > 0) scheduler.invalidateIneligibleWatches();
      return changed;
    },
    publish: ports.publish,
  };
}

export type ScheduledTasks = ReturnType<typeof createScheduledTasks>;
