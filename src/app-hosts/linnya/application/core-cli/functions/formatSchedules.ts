import type { ZodError } from 'zod';
import { formatAgentTimestamp } from '@app/schemas';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskRunsResult, ScheduledTasksListResult } from '@app/schemas/scheduled-tasks';
import type { ScheduledTasks } from '../../scheduled-tasks';

const FULL_ACCESS = 'Tell the user that this task runs unattended with full access and may do high-risk operations without asking.';
const TIMER_OFF = 'This Linnya is not starting tasks on their schedule right now.';
const FOLDER_WRITABLE_NEXT = 'At Standard permission your commands can write here from the next one on, so write the script in a separate command.';
const AWAITING_ENABLE: Readonly<Record<LinnyaCommandEnvironment, string>> = {
  terminal: 'This task is off until the user turns it on under Scheduled tasks (定时任务) in Linnya. Tell them what it runs and when, then stop. You cannot turn it on.',
  agent_shell: 'This task is off because a caller outside Linnya set it up. Resume it only when the user agrees.',
};
/** 停着的任务改好了、试跑成功了，到点也不会运行。不写明，调用方会告诉用户已经办好。 */
const OFF: Readonly<Record<LinnyaCommandEnvironment, string>> = {
  terminal: 'This task is off, so it will not run on its schedule. Only the user can turn it on, under Scheduled tasks (定时任务) in Linnya.',
  agent_shell: 'This task is off, so it will not run on its schedule. linnya schedules resume turns it on.',
};
const FINISHED = 'This one-time task has already run and will not run again by itself. If it should, give it a new time with --once.';

/** 校验失败按选项名说明，直接对应要改的那个参数。时间有三种写法，说调用方用的那一种。 */
export function describeSchedulesIssues(error: ZodError, timeOption: string): string {
  const names: Readonly<Record<string, string>> = { model_config_id: 'model', permission_level: 'permission', args: 'arg', schedule: timeOption };
  return error.issues.map(({ path, message }) => {
    const field = String(path[0] === 'command' ? path[1] : path[0]);
    return `--${names[field] ?? field.replace(/_/gu, '-')}: ${message}`;
  }).join('\n');
}

function describeRun({ id, status, reason, trigger, planned_at, started_at, ended_at, skipped_count, command_result, deliveries, conversation_id }: ScheduledTaskRun) {
  return { id, status, reason, trigger, planned_at, started_at, ended_at,
    ...(skipped_count > 1 && { skipped_count }),
    ...(command_result && { command_result }),
    ...(deliveries && { deliveries }),
    ...(conversation_id !== null && { conversation_id }) };
}

/** `linnya schedules` 的输出。每条命令只写一个 JSON 值，给 Agent 和脚本直接读。 */
export function createSchedulesReport(tasks: ScheduledTasks, environment: LinnyaCommandEnvironment, agentName: (id: string) => string | undefined) {
  const timeZone = tasks.timeZone();
  const time = (value: number) => formatAgentTimestamp(value, { timeZone });
  /** 时刻一律带时差：调用方终端的时区不一定是这台电脑的。 */
  const json = (value: object) => ({
    exitCode: 0,
    stdout: `${JSON.stringify(value, (key, entry: unknown) => (typeof entry === 'number' && /(?:_at|At)$/u.test(key) ? time(entry) : entry))}\n`,
    stderr: '',
  });

  function describe(task: ScheduledTask) {
    const { id, name, enabled, state, schedule, next_run_at, missed_policy, permission_level, last_run, run_count, consecutive_failures, created_at, updated_at, revision } = task;
    const preview = tasks.preview(schedule, undefined, task.command ? 'command' : 'agent');
    return {
      id, name, enabled, state,
      watch_folder: task.watch_folder, watch_status: task.watch_status, watch_reason: task.watch_reason,
      ...(task.command
        ? { execution: 'command', command: task.command }
        : { execution: 'agent', prompt: task.prompt, agent: task.agent, agent_name: agentName(task.agent), model_config_id: task.model_config_id, model_unavailable: task.model_unavailable }),
      schedule, next_run_at,
      // 任务关着时没有下次运行，这里仍给出按计划会是哪几次，用来核对时间写对了没有。
      schedule_preview: preview.ok ? preview.next_runs.map(time) : [],
      missed_policy, permission_level, last_run: last_run && describeRun(last_run), run_count, consecutive_failures, created_at, updated_at, revision,
    };
  }

  /** 任务到点为什么不会运行，以及谁能让它运行。 */
  function whyOff({ enabled, state }: ScheduledTask) {
    if (state === 'awaiting_enable') return [AWAITING_ENABLE[environment]];
    if (state === 'finished') return [FINISHED];
    return enabled ? [] : [OFF[environment]];
  }

  function notice(task: ScheduledTask, ...more: readonly string[]) {
    const refusesRunNow = environment === 'terminal' && task.state === 'awaiting_enable';
    const sentences = [
      ...more,
      ...whyOff(task),
      ...(task.permission_level === 'full_access' ? [FULL_ACCESS] : []),
      ...(tasks.timerRunning() ? [] : [refusesRunNow ? TIMER_OFF : `${TIMER_OFF} run-now still works.`]),
    ];
    return sentences.length > 0 ? { notice: sentences.join(' ') } : {};
  }

  return {
    /** 可写范围在每条命令启动前读取，刚由这条命令建好的保留目录下一条才写得进去。 */
    folder: (folder: NonNullable<Awaited<ReturnType<ScheduledTasks['scriptFolder']>>>) => json({
      ...folder, ...(environment === 'agent_shell' && folder.source === 'linnya' && { notice: FOLDER_WRITABLE_NEXT }),
    }),
    list: ({ tasks: all }: ScheduledTasksListResult) => json({
      time_zone: timeZone,
      timer_running: tasks.timerRunning(),
      tasks: all.map(({ id, name, enabled, state, agent, command, schedule, next_run_at, last_run, watch_folder, watch_status, watch_reason }) => ({
        id, name, enabled, state, watch_folder, watch_status, watch_reason,
        ...(!command && { agent, agent_name: agentName(agent) }), execution: command ? 'command' : 'agent', schedule, next_run_at, last_run: last_run && describeRun(last_run),
      })),
    }),
    task: (task: ScheduledTask) => json({ ...describe(task), ...notice(task) }),
    // 指令是调用方自己刚写的，不再原样送回去。
    changed: (task: ScheduledTask) => json({ ...describe(task), prompt: undefined, ...notice(task) }),
    started: (task: ScheduledTask) => json({ ...describe(task), prompt: undefined, ...notice(task, task.last_run?.status === 'skipped'
      ? 'Nothing was started: the previous run has not finished.'
      : 'The outcome is not known yet. Read it with linnya schedules runs.') }),
    runs: ({ runs, has_more }: ScheduledTaskRunsResult) => json({ runs: runs.map(describeRun), has_more }),
  };
}
