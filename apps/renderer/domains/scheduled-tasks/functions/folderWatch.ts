import type { ScheduledTask, ScheduledTaskSchedule } from '@app/schemas/scheduled-tasks';
import type { ScheduledTaskMessageResolver } from '../definitions/scheduledTaskMessages';
import type { TaskExecutionMode } from './commandDraft';
import type { ScheduledTaskPresentation } from './presentScheduledTask';

/** 后端定时任务目录监听状态联合。 */
export type ScheduledTaskWatchStatus = 'off' | 'watching' | 'pending' | 'unavailable' | 'inactive';

/** 仅周期执行的本地命令支持「文件夹变化时也运行」；Agent 任务与一次性任务不支持。 */
export function supportsFolderWatch(
  mode: TaskExecutionMode,
  scheduleKind: ScheduledTaskSchedule['kind'],
): boolean {
  return mode === 'command' && scheduleKind !== 'once';
}

/**
 * 读取任务当前的目录监听状态：后端显式给出 `watch_status` 时以它为准，
 * 缺省时仅做保守推导，不自行猜测目录是否可访问。
 */
export function resolveTaskWatchStatus(
  task: Pick<ScheduledTask, 'command' | 'schedule' | 'enabled' | 'state' | 'watch_folder' | 'watch_status'>,
): ScheduledTaskWatchStatus {
  if (task.watch_status) return task.watch_status;
  if (!task.command || !task.watch_folder || task.schedule.kind === 'once') return 'off';
  if (!task.enabled || task.state === 'finished') return 'inactive';
  return 'pending';
}

/** 将目录监听状态投影为本地化文字与语义色调。 */
export function presentWatchStatus(
  status: ScheduledTaskWatchStatus,
  message: ScheduledTaskMessageResolver,
): ScheduledTaskPresentation {
  switch (status) {
    case 'watching':
      return { text: message('scheduledTasks.watch.status.watching'), tone: 'success' };
    case 'pending':
      return { text: message('scheduledTasks.watch.status.pending'), tone: 'progress' };
    case 'unavailable':
      return { text: message('scheduledTasks.watch.status.unavailable'), tone: 'error' };
    case 'inactive':
      return { text: message('scheduledTasks.watch.status.inactive'), tone: 'muted' };
    case 'off':
      return { text: message('scheduledTasks.watch.status.off'), tone: 'muted' };
  }
}

/**
 * 推导创建或更新本地命令请求中的可选 `watch_folder` 字段：
 * - 一次性任务不允许开启；若原任务已开启，更新时显式传 `false` 关闭；
 * - 周期任务开启时传 `true`；关闭且原任务曾开启时显式传 `false`，否则省略保持请求紧凑。
 */
export function resolveCommandWatchFolderForSave(input: {
  readonly watchFolder: boolean;
  readonly scheduleKind: ScheduledTaskSchedule['kind'];
  readonly previousWatchFolder?: boolean;
}): boolean | undefined {
  if (input.scheduleKind === 'once') {
    return input.previousWatchFolder ? false : undefined;
  }
  if (input.watchFolder) return true;
  return input.previousWatchFolder ? false : undefined;
}
