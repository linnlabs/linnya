import type { ScheduledCommand, ScheduledCommandResult, ScheduledTaskNotification, ScheduledTaskSettings, ScheduledTaskSettingsSetRequest } from '@app/schemas/scheduled-tasks';
import type { ScheduledRunRecord, ScheduledTaskRecord, ScheduledTaskStore } from './scheduledTaskStore';

export type ScheduledExecutionState = 'running' | 'awaiting_approval' | 'awaiting_answer' | 'completed' | 'failed' | 'interrupted' | 'missing';

export interface ScheduledExecutionFact {
  readonly state: ScheduledExecutionState;
  readonly runId: string | null;
  readonly pendingCommand?: ScheduledCommand;
}

export interface ScheduledCommandPort {
  /** 保存时把相对目录固定为项目下的绝对目录。 */
  bindDirectory(projectId: string, cwd: string): Promise<string | undefined>;
  execute(input: {
    readonly command: ScheduledCommand;
    readonly projectId: string;
    readonly taskId: string;
    readonly runId: string;
    readonly permission: ScheduledTaskRecord['permission_level'];
    readonly signal: AbortSignal;
    /** 等用户决定要不要运行，写明批准后这一次改用哪一档。 */
    readonly requestApproval: (permission: ScheduledTaskRecord['permission_level']) => Promise<boolean>;
  }): Promise<ScheduledCommandResult>;
}

export interface ScheduledTaskExecutionPort {
  start(task: ScheduledTaskRecord, run: ScheduledRunRecord, modelId: string, prepared: (conversationId: string) => void): Promise<string>;
  read(runs: readonly ScheduledRunRecord[]): Promise<ReadonlyMap<string, ScheduledExecutionFact>>;
  stop(conversationId: string, runId: string, reason: string): Promise<void>;
}

export interface ScheduledTaskSchedulerLifecycle {
  start(): void;
  stop(): Promise<void>;
  /** 应用退出或安装更新会先暂停正在执行的运行；必须在发起暂停之前调用，调度器才能认出这次暂停不是用户停的。 */
  expectAppExitPause(): void;
  activeCount(): Promise<number>;
}

export interface ScheduledTaskPorts {
  readonly store: ScheduledTaskStore;
  readonly schedulerEnabled: boolean;
  readonly now: () => number;
  readonly timezone: () => string;
  readonly refreshTimezone?: () => Promise<void>;
  readonly buildTime?: number;
  readonly projectExists: (projectId: string) => boolean;
  readonly defaultModel: () => string | null;
  readonly modelAvailable: (id: string) => boolean;
  readonly execution: ScheduledTaskExecutionPort;
  readonly command?: ScheduledCommandPort;
  readonly settings: {
    read(): ScheduledTaskSettings;
    write(settings: ScheduledTaskSettingsSetRequest): void;
  };
  readonly usage: (run: ScheduledRunRecord) => number | null;
  readonly storage: (taskId: string) => number | null;
  readonly measureStorage?: (projectId: string, conversationId: string) => Promise<void>;
  readonly publish: () => void;
  readonly notify: (notification: ScheduledTaskNotification) => Promise<void>;
  readonly logError: (message: string, error: unknown) => void;
}
