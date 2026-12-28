import type { ScheduledTaskWatchReason, ScheduledTaskWatchStatus } from '@app/schemas/scheduled-tasks';
import { FOLDER_WATCH_MIN_INTERVAL_MS, type TaskWatchSnapshot } from '../definitions/folderWatch';
import type { ScheduledRunRecord, ScheduledTaskRecord } from '../definitions/scheduledTaskStore';

/** 浏览器与常见下载器/编辑器的临时落盘后缀（不区分大小写）。 */
const IGNORED_TEMP_DOWNLOAD_SUFFIXES = [
  '.crdownload',
  '.part',
  '.download',
  '.partial',
  '.filepart',
  '.opdownload',
  '.tmp',
  '.temp',
  '.aria2',
  '.!ut',
  '.!qb',
] as const;

/**
 * 过滤无关噪声写入：点号开头的隐藏条目、办公软件锁文件 `~$` 与临时下载后缀。
 * 平台未提供文件名（null/空串）时不盲目丢弃，由合并与节流窗口兜底。
 */
export function isIgnoredWatchFilename(filename: string | null | undefined): boolean {
  if (!filename) return false;
  const segments = filename.split(/[/\\]+/u).filter(segment => segment.length > 0);
  if (segments.length === 0) return false;
  for (const segment of segments) {
    if (segment.startsWith('.') || segment.startsWith('~$')) return true;
  }
  const leaf = segments[segments.length - 1].toLowerCase();
  return IGNORED_TEMP_DOWNLOAD_SUFFIXES.some(suffix => leaf.endsWith(suffix));
}

/** 不触碰磁盘即可确定的监听资格规则；完整路径与风险校验仍委托生产命令端口。 */
export function checkStaticFolderWatchEligibility(task: ScheduledTaskRecord): ScheduledTaskWatchReason | null {
  if (!task.command) return 'command_required';
  if (task.schedule.kind === 'once') return 'recurring_required';
  if (task.permission_level !== 'standard') return 'standard_required';
  if (task.command.entry === undefined) {
    return 'entry_required';
  }
  return null;
}

/** 仅桌面开启调度、宿主运行中、时钟正常且任务启用时才激活监听。 */
export function resolveInactiveWatchReason(context: {
  readonly schedulerEnabled: boolean;
  readonly started: boolean;
  readonly clockAnomalous: boolean;
  readonly task: ScheduledTaskRecord;
}): ScheduledTaskWatchReason | null {
  if (!context.schedulerEnabled) return 'scheduler_disabled';
  if (!context.task.enabled) {
    if (context.task.awaiting_user_enable) {
      return 'awaiting_enable';
    }
    if (context.task.paused_reason === 'failures') {
      return 'paused_failures';
    }
    if (context.task.paused_reason === 'unviewed') {
      return 'paused_unviewed';
    }
    if (context.task.paused_reason === 'one_shot_done') {
      return 'finished';
    }
    return 'paused';
  }
  if (!context.started) return 'scheduler_stopped';
  if (context.clockAnomalous) return 'clock_anomaly';
  return null;
}

/** 计算同一任务距离下一次允许目录额外运行还需等待的毫秒数。时钟回拨时不卡死。 */
export function remainingFolderWatchCooldownMs(
  now: number,
  lastFolderRunAt: number | null,
  minIntervalMs = FOLDER_WATCH_MIN_INTERVAL_MS,
): number {
  if (lastFolderRunAt === null || now < lastFolderRunAt) return 0;
  return Math.max(0, minIntervalMs - (now - lastFolderRunAt));
}

/** 只要该任务已有排队或执行中的运行，目录触发就不入队、更不冲掉已有排队项。 */
export function shouldAcceptFolderChangeRun(
  pendingRuns: readonly ScheduledRunRecord[],
  taskId: string,
): boolean {
  return !pendingRuns.some(run => run.task_id === taskId && (run.status === 'queued' || run.status === 'admitted'));
}

/** 将内部监听状态投影到公开 ScheduledTask DTO 字段。Agent 任务省略命令专属监听字段。 */
export function projectTaskWatchFields(
  task: ScheduledTaskRecord,
  snapshot: TaskWatchSnapshot | undefined,
  hasQueuedFolderRun: boolean,
): {
  readonly watch_folder?: boolean;
  readonly watch_status?: ScheduledTaskWatchStatus;
  readonly watch_reason?: ScheduledTaskWatchReason;
} {
  if (!task.command) return {};
  if (!task.watch_folder) {
    return { watch_folder: false, watch_status: 'off' };
  }
  if (!snapshot) {
    return {
      watch_folder: true,
      watch_status: 'inactive',
      watch_reason: 'scheduler_stopped',
    };
  }
  const status: ScheduledTaskWatchStatus =
    snapshot.status === 'watching' && hasQueuedFolderRun ? 'pending' : snapshot.status;
  return {
    watch_folder: true,
    watch_status: status,
    ...(snapshot.reason ? { watch_reason: snapshot.reason } : {}),
  };
}
