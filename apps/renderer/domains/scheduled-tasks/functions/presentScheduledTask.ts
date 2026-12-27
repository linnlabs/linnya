import {
  describeScheduledCommandResult,
  SCHEDULED_TASK_FAILURE_PAUSE_COUNT,
  type ScheduledCommand,
  type ScheduledCommandResult,
  type ScheduledTask,
  type ScheduledTaskMutationErrorCode,
  type ScheduledTaskRun,
  type ScheduledTaskRunReason,
} from '@app/schemas/scheduled-tasks';
import type {
  ScheduledTaskMessageKey,
  ScheduledTaskMessageResolver,
  ScheduledTaskRuntimeMessageKey,
  ScheduledTaskRuntimeMessageResolver,
} from '../definitions/scheduledTaskMessages';

export type ScheduledTaskTone = 'neutral' | 'progress' | 'success' | 'warning' | 'error' | 'muted';

export interface ScheduledTaskPresentation {
  readonly text: string;
  readonly tone: ScheduledTaskTone;
}

/** 列表和详情里的一句状态。下次运行时间由调用方按当前语言格式化后传入。 */
export function presentTaskState(
  task: Pick<ScheduledTask, 'state'>,
  message: ScheduledTaskRuntimeMessageResolver,
  nextRunText: string | null,
): ScheduledTaskPresentation {
  switch (task.state) {
    case 'scheduled':
      return nextRunText === null
        ? { text: message('scheduledTasks.detail.enabled'), tone: 'neutral' }
        : { text: message('scheduledTasks.state.scheduled', { time: nextRunText }), tone: 'neutral' };
    case 'running':
      return { text: message('scheduledTasks.state.running'), tone: 'progress' };
    case 'queued':
      return { text: message('scheduledTasks.state.queued'), tone: 'muted' };
    case 'awaiting_approval':
      return { text: message('scheduledTasks.state.awaitingApproval'), tone: 'warning' };
    case 'awaiting_enable':
      return { text: message('scheduledTasks.state.awaitingEnable'), tone: 'warning' };
    case 'paused':
      return { text: message('scheduledTasks.state.paused'), tone: 'muted' };
    case 'paused_after_failures':
      return { text: message('scheduledTasks.state.pausedAfterFailures'), tone: 'error' };
    case 'paused_unviewed':
      return { text: message('scheduledTasks.state.pausedUnviewed'), tone: 'warning' };
    case 'paused_agent_deleted':
      return { text: message('scheduledTasks.state.pausedAgentDeleted'), tone: 'warning' };
    case 'finished':
      return { text: message('scheduledTasks.state.finished'), tone: 'muted' };
  }
}

export type ScheduledTaskBannerAction = 'open_approval' | 'command_approval' | 'resume' | 'edit';

export interface ScheduledTaskBanner {
  readonly text: string;
  readonly tone: ScheduledTaskTone;
  readonly action: { readonly kind: ScheduledTaskBannerAction; readonly label: string };
}

export function isCommandTask(
  task: Pick<ScheduledTask, 'command'>,
): task is Pick<ScheduledTask, 'command'> & { readonly command: ScheduledCommand } {
  return task.command !== undefined;
}

/** 详情顶部的提示：需要用户处理的情况才有，同一时间只给最要紧的一条。 */
export function resolveTaskBanner(
  task: Pick<ScheduledTask, 'state' | 'agent_unavailable' | 'model_unavailable' | 'model_config_id' | 'consecutive_failures'>
    & Partial<Pick<ScheduledTask, 'command'>>,
  message: ScheduledTaskMessageResolver,
  options?: { readonly modelFromAgent?: boolean },
): ScheduledTaskBanner | null {
  if (task.state === 'awaiting_approval') {
    if (task.command) {
      return {
        text: message('scheduledTasks.banner.commandAwaitingApproval'),
        tone: 'warning',
        action: { kind: 'command_approval', label: message('scheduledTasks.command.allowOnceStandard') },
      };
    }
    return {
      text: message('scheduledTasks.banner.awaitingApproval'),
      tone: 'warning',
      action: { kind: 'open_approval', label: message('scheduledTasks.banner.awaitingApprovalAction') },
    };
  }
  if (task.agent_unavailable && task.state !== 'finished') {
    return {
      text: message('scheduledTasks.banner.agentDeleted'),
      tone: 'warning',
      action: { kind: 'edit', label: message('scheduledTasks.banner.changeAgentAction') },
    };
  }
  if (task.state === 'awaiting_enable') {
    return {
      text: message('scheduledTasks.banner.awaitingEnable'),
      tone: 'warning',
      action: { kind: 'resume', label: message('scheduledTasks.banner.enableAction') },
    };
  }
  if (task.state === 'paused_after_failures') {
    return {
      text: message('scheduledTasks.banner.pausedAfterFailures', {
        count: Math.max(task.consecutive_failures, SCHEDULED_TASK_FAILURE_PAUSE_COUNT),
      }),
      tone: 'error',
      action: { kind: 'resume', label: message('scheduledTasks.banner.resumeAction') },
    };
  }
  if (task.state === 'paused_unviewed') {
    return {
      text: message('scheduledTasks.banner.pausedUnviewed'),
      tone: 'warning',
      action: { kind: 'resume', label: message('scheduledTasks.banner.resumeAction') },
    };
  }
  if (task.model_unavailable && task.state !== 'finished') {
    if (options?.modelFromAgent) {
      return {
        text: message('scheduledTasks.banner.agentModelUnavailable'),
        tone: 'error',
        action: { kind: 'edit', label: message('scheduledTasks.banner.changeAgentAction') },
      };
    }
    return {
      text: message(task.model_config_id === null
        ? 'scheduledTasks.banner.defaultModelUnavailable'
        : 'scheduledTasks.banner.modelUnavailable'),
      tone: 'error',
      action: { kind: 'edit', label: message('scheduledTasks.banner.modelUnavailableAction') },
    };
  }
  return null;
}

const RUN_STATUS: Readonly<Record<ScheduledTaskRun['status'], { key: ScheduledTaskMessageKey; tone: ScheduledTaskTone }>> = {
  queued: { key: 'scheduledTasks.runStatus.queued', tone: 'muted' },
  running: { key: 'scheduledTasks.runStatus.running', tone: 'progress' },
  awaiting_approval: { key: 'scheduledTasks.runStatus.awaitingApproval', tone: 'warning' },
  completed: { key: 'scheduledTasks.runStatus.completed', tone: 'success' },
  failed: { key: 'scheduledTasks.runStatus.failed', tone: 'error' },
  skipped: { key: 'scheduledTasks.runStatus.skipped', tone: 'muted' },
  interrupted: { key: 'scheduledTasks.runStatus.interrupted', tone: 'warning' },
  superseded: { key: 'scheduledTasks.runStatus.superseded', tone: 'muted' },
};

const RUN_REASON: Readonly<Record<ScheduledTaskRunReason, ScheduledTaskRuntimeMessageKey>> = {
  app_not_running: 'scheduledTasks.runReason.appNotRunning',
  previous_still_running: 'scheduledTasks.runReason.previousStillRunning',
  previous_awaiting_approval: 'scheduledTasks.runReason.previousAwaitingApproval',
  missed_policy_skip: 'scheduledTasks.runReason.missedPolicySkip',
  outside_catch_up_window: 'scheduledTasks.runReason.outsideCatchUpWindow',
  model_unavailable: 'scheduledTasks.runReason.modelUnavailable',
  agent_unavailable: 'scheduledTasks.runReason.agentUnavailable',
  run_failed: 'scheduledTasks.runReason.runFailed',
  app_quit: 'scheduledTasks.runReason.appQuit',
  stopped_by_user: 'scheduledTasks.runReason.stoppedByUser',
  task_deleted: 'scheduledTasks.runReason.taskDeleted',
  project_deleted: 'scheduledTasks.runReason.projectDeleted',
};

export function runReasonText(reason: ScheduledTaskRunReason, message: ScheduledTaskRuntimeMessageResolver): string {
  return message(RUN_REASON[reason]);
}

const COMMAND_RESULT_DESCRIPTION_KEYS = {
  killed_by_signal: 'scheduledTasks.inspector.desc.killedBySignal',
  directory_unavailable: 'scheduledTasks.inspector.desc.directoryUnavailable',
  program_unavailable: 'scheduledTasks.inspector.desc.programUnavailable',
  entry_unavailable: 'scheduledTasks.inspector.desc.entryUnavailable',
  permission_denied: 'scheduledTasks.inspector.desc.permissionDenied',
  approval_rejected: 'scheduledTasks.inspector.desc.approvalRejected',
  timed_out: 'scheduledTasks.inspector.desc.timedOut',
  output_limit_exceeded: 'scheduledTasks.inspector.desc.outputLimitExceeded',
  launch_failed: 'scheduledTasks.inspector.desc.launchFailed',
  observation_failed: 'scheduledTasks.inspector.desc.observationFailed',
  interrupted: 'scheduledTasks.inspector.desc.interrupted',
} as const satisfies Record<Exclude<ScheduledCommandResult['kind'], 'exited' | 'cleanup_failed'>, ScheduledTaskMessageKey>;

export function commandResultDescription(
  result: ScheduledCommandResult,
  message: ScheduledTaskMessageResolver,
): string | null {
  if (result.kind === 'exited') {
    return result.exit_code === 0
      ? null
      : message('scheduledTasks.inspector.desc.exitedNonZero', { code: result.exit_code });
  }
  if (result.kind === 'cleanup_failed') {
    return message(result.tree_empty ? 'scheduledTasks.inspector.desc.releaseFailed' : 'scheduledTasks.inspector.desc.treeUnconfirmed');
  }
  return message(COMMAND_RESULT_DESCRIPTION_KEYS[result.kind]);
}

/** 保存本地命令时没通过启动前的核对，用界面自己的话说明，并写出实际查找的位置；其余原因返回 null。 */
export function commandSaveFailureText(
  { code, path }: { readonly code: ScheduledTaskMutationErrorCode; readonly path?: string },
  message: ScheduledTaskMessageResolver,
): string | null {
  if (code !== 'directory_unavailable' && code !== 'program_unavailable' && code !== 'entry_unavailable') return null;
  if (path === undefined) return message(COMMAND_RESULT_DESCRIPTION_KEYS[code]);
  return message(code === 'entry_unavailable'
    ? 'scheduledTasks.editor.commandEntryNotFound'
    : 'scheduledTasks.editor.commandCwdNotFound', { path });
}

export function commandResultTone(result: ScheduledCommandResult): ScheduledTaskTone {
  if (result.kind === 'exited') return result.exit_code === 0 ? 'success' : 'error';
  return result.kind === 'interrupted' ? 'warning' : 'error';
}

export function isCommandConfigError(result: ScheduledCommandResult | undefined): boolean {
  return result?.kind === 'directory_unavailable'
    || result?.kind === 'program_unavailable'
    || result?.kind === 'entry_unavailable';
}

export function formatCommandDuration(
  durationMs: number,
  message: ScheduledTaskMessageResolver,
): string {
  const safeMs = Math.max(0, durationMs);
  if (safeMs < 1_000) return message('scheduledTasks.runs.durationUnderSecond');
  if (safeMs < MINUTE_MS) {
    const seconds = safeMs < 10_000 ? Math.round(safeMs / 100) / 10 : Math.round(safeMs / 1_000);
    return message('scheduledTasks.runs.durationSeconds', { seconds });
  }
  const totalSeconds = Math.round(safeMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0
    ? message('scheduledTasks.runs.duration', { minutes })
    : message('scheduledTasks.runs.durationMinutesSeconds', { minutes, seconds });
}

/** 找到当前处于待批准或运行中的命令运行，即使后续计划被跳过也能定位真实活动运行。 */
export function findActiveCommandRun(
  runs: readonly ScheduledTaskRun[],
  lastRun: ScheduledTaskRun | null,
): ScheduledTaskRun | null {
  const fromRuns = runs.find(run => run.status === 'awaiting_approval' || run.status === 'running');
  if (fromRuns) return fromRuns;
  if (lastRun && (lastRun.status === 'awaiting_approval' || lastRun.status === 'running')) return lastRun;
  return null;
}

/** 本地命令详情默认选中当前选中的记录；否则优先选中待批准/运行中的记录，再退回最新记录。 */
export function pickDefaultSelectedCommandRunId(
  runs: readonly ScheduledTaskRun[],
  currentSelectedId: string | null,
  previousHead?: string,
): string | null {
  if (runs.length === 0) return null;
  // “立即运行”产生的新记录应直接展示。自动刷新时，正在回看旧记录的用户保留原选择。
  if (previousHead && previousHead !== runs[0].id && runs[0].trigger === 'manual') return runs[0].id;
  if (currentSelectedId !== null && currentSelectedId !== previousHead && runs.some(run => run.id === currentSelectedId)) {
    return currentSelectedId;
  }
  const active = runs.find(run => run.status === 'awaiting_approval' || run.status === 'running');
  return (active ?? runs[0])?.id ?? null;
}

export function presentCommandRunBadge(
  run: ScheduledTaskRun,
  message: ScheduledTaskMessageResolver,
  locale: string,
): string {
  if (run.status === 'completed' && run.started_at !== null && run.ended_at !== null) {
    return formatCommandDuration(run.ended_at - run.started_at, message);
  }
  if (run.command_result?.kind === 'exited' && run.command_result.exit_code !== 0) {
    return describeScheduledCommandResult(run.command_result, locale);
  }
  if (run.status === 'awaiting_approval') return message('scheduledTasks.runStatus.awaitingApproval');
  if (run.status === 'running') return message('scheduledTasks.runStatus.running');
  return '';
}

export function runStatusText(
  status: ScheduledTaskRun['status'],
  message: ScheduledTaskMessageResolver,
): { readonly text: string; readonly tone: ScheduledTaskTone } {
  const item = RUN_STATUS[status];
  return { text: message(item.key), tone: item.tone };
}

/** 将运行触发来源统一投影为界面文案，列表行与运行详情共用这一份规则。 */
export function runTriggerLabel(
  trigger: ScheduledTaskRun['trigger'],
  message: ScheduledTaskMessageResolver,
): string {
  switch (trigger) {
    case 'manual':
      return message('scheduledTasks.runs.manual');
    case 'catch_up':
      return message('scheduledTasks.runs.catchUp');
    case 'folder_change':
      return message('scheduledTasks.runs.folderChange');
    case 'schedule':
      return message('scheduledTasks.runs.triggerSchedule');
  }
}

export interface ScheduledTaskRunPresentation {
  /** 这次的结果：完成写用时或进程退出结果，其余写状态和原因。 */
  readonly resultText: string;
  readonly tone: ScheduledTaskTone;
  /** 手动 / 补跑 / 文件夹变化的小标记；普通计划运行不重复标注。 */
  readonly triggerText: string | null;
  /** 比计划晚了一分钟以上才开始、结果里又没写排队多久时，另写开始时刻；否则为 null。 */
  readonly lateStartAt: number | null;
}

const MINUTE_MS = 60_000;

/** 运行记录一行的结果。计划时刻与开始时刻由视图按时间格式另行显示。 */
export function presentRun(run: ScheduledTaskRun, message: ScheduledTaskMessageResolver, locale: string): ScheduledTaskRunPresentation {
  const status = RUN_STATUS[run.status];
  const triggerText = run.trigger === 'schedule' ? null : runTriggerLabel(run.trigger, message);
  const waited = run.started_at === null ? 0 : run.started_at - run.planned_at;
  let lateStartAt = waited >= MINUTE_MS ? run.started_at : null;
  let detail = '';
  if (run.command_result) {
    const result = describeScheduledCommandResult(run.command_result, locale);
    if (run.status === 'completed' && run.command_result.kind === 'exited' && run.command_result.exit_code === 0) {
      detail = result;
    } else if (run.status === 'failed') {
      detail = result;
    } else if (run.status === 'interrupted') {
      detail = run.reason ? runReasonText(run.reason, message) : result;
    } else if (run.reason) {
      detail = runReasonText(run.reason, message);
    }
  } else if (run.reason) {
    const reason = runReasonText(run.reason, message);
    detail = run.skipped_count > 1
      ? message('scheduledTasks.runs.skippedTimes', { reason, count: run.skipped_count })
      : reason;
  } else if (run.status === 'completed' && run.started_at !== null && run.ended_at !== null) {
    if (run.trigger === 'schedule' && waited >= MINUTE_MS) {
      lateStartAt = null;
      detail = message('scheduledTasks.runs.queuedWait', { minutes: Math.round(waited / MINUTE_MS) });
    } else {
      const took = run.ended_at - run.started_at;
      detail = took < MINUTE_MS
        ? message('scheduledTasks.runs.durationUnderMinute')
        : message('scheduledTasks.runs.duration', { minutes: Math.round(took / MINUTE_MS) });
    }
  }
  const statusText = message(status.key);
  const resultText = detail === '' ? statusText
    : run.status === 'completed' ? detail
      : message('scheduledTasks.runs.statusWithDetail', { status: statusText, detail });
  return { resultText, tone: status.tone, triggerText, lateStartAt };
}

export interface ScheduledTaskProjectGroup {
  readonly projectId: string;
  readonly projectName: string | null;
  readonly tasks: readonly ScheduledTask[];
}

/** 列表分组：有任务的当前项目在前，其余按项目名排；项目内保持 App Server 给的顺序。 */
export function groupTasksByProject(
  tasks: readonly ScheduledTask[],
  currentProjectId: string | null,
  projectName: (projectId: string) => string | null,
  locale: string,
): readonly ScheduledTaskProjectGroup[] {
  const byProject = new Map<string, ScheduledTask[]>();
  for (const task of tasks) {
    const list = byProject.get(task.project_id) ?? [];
    list.push(task);
    byProject.set(task.project_id, list);
  }
  const collator = new Intl.Collator(locale);
  return [...byProject.entries()]
    .map(([projectId, list]) => ({ projectId, projectName: projectName(projectId), tasks: list }))
    .sort((a, b) => {
      if (a.projectId === currentProjectId) return -1;
      if (b.projectId === currentProjectId) return 1;
      if (a.projectName === null) return 1;
      if (b.projectName === null) return -1;
      return collator.compare(a.projectName, b.projectName);
    });
}

/** 进程状态与各次写入独立。例如进程中断前已提交的批次仍然有效。 */
export function presentDeliveries(run: ScheduledTaskRun, message: ScheduledTaskMessageResolver) {
  return (run.deliveries ?? []).map(({ targetId, ruleId, batchId, result }) => {
    const batch = message('scheduledTasks.delivery.batch', { batch: batchId });
    const destination = message('scheduledTasks.delivery.destination', {
      table: 'targetName' in result && result.targetName ? result.targetName : targetId,
      rule: 'ruleName' in result ? result.ruleName : ruleId,
    });
    const base = { batch, destination };
    if (result.status === 'unconfirmed') return {
      ...base, tone: 'warning', label: message('scheduledTasks.delivery.unconfirmed'),
      detail: message('scheduledTasks.delivery.unknownNote'),
    };
    if (result.status === 'rejected') return {
      ...base, tone: 'error', label: message('scheduledTasks.delivery.rejected'), detail: result.message,
    };
    const detail = message('scheduledTasks.delivery.counts', {
      added: result.createdCount, changed: result.changedCount, same: result.unchangedCount,
    });
    if (result.status === 'preview') return {
      ...base, tone: 'neutral', label: message('scheduledTasks.delivery.preview'), detail: result.message ?? detail,
    };
    if (result.replayed) return {
      ...base, tone: 'neutral', label: message('scheduledTasks.delivery.replayed'),
      detail: message('scheduledTasks.delivery.replayNote'),
    };
    const status = result.createdCount || result.changedCount ? 'committed'
      : result.unchangedCount ? 'unchanged' : 'empty';
    return { ...base, tone: 'success', label: message(`scheduledTasks.delivery.${status}`), detail };
  });
}
