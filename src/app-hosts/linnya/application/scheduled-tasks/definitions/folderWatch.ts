import type { ScheduledTaskWatchReason, ScheduledTaskWatchStatus } from '@app/schemas/scheduled-tasks';

/** 连续目录写入后的安静合并时长（1 秒）。 */
export const FOLDER_WATCH_QUIET_MS = 1_000;
/** 持续写入时单轮合并的最长等待时长（5 秒）。 */
export const FOLDER_WATCH_MAX_WAIT_MS = 5_000;
/** 同一任务两次目录触发额外运行的最短间隔（60 秒）。 */
export const FOLDER_WATCH_MIN_INTERVAL_MS = 60_000;

export interface FolderWatchTimings {
  readonly quietMs: number;
  readonly maxWaitMs: number;
  readonly minIntervalMs: number;
}

export const DEFAULT_FOLDER_WATCH_TIMINGS: FolderWatchTimings = Object.freeze({
  quietMs: FOLDER_WATCH_QUIET_MS,
  maxWaitMs: FOLDER_WATCH_MAX_WAIT_MS,
  minIntervalMs: FOLDER_WATCH_MIN_INTERVAL_MS,
});

export interface FolderWatchSubscription {
  close(): void;
}

/**
 * 底层目录观察端口。回调只做唤醒，绝不向调度层或脚本传递变更文件路径。
 */
export interface FolderWatchPort {
  watch(
    directory: string,
    handlers: {
      readonly onChange: () => void;
      readonly onError: (error: unknown) => void;
    },
  ): FolderWatchSubscription;
}

export type ScheduledCommandWatchEligibility =
  | { readonly eligible: true; readonly directory: string }
  | { readonly eligible: false; readonly reason: ScheduledTaskWatchReason };

export interface TaskWatchSnapshot {
  readonly status: ScheduledTaskWatchStatus;
  readonly reason?: ScheduledTaskWatchReason;
}
