import type { ScheduledCommand, ScheduledCommandResult, ScheduledTaskNotification, ScheduledTaskSettings, ScheduledTaskSettingsSetRequest } from '@app/schemas/scheduled-tasks';
import type { FolderWatchPort, FolderWatchTimings, ScheduledCommandWatchEligibility } from './folderWatch';
import type { ScheduledRunRecord, ScheduledTaskRecord, ScheduledTaskStore } from './scheduledTaskStore';

export type ScheduledExecutionState = 'running' | 'awaiting_approval' | 'awaiting_answer' | 'completed' | 'failed' | 'interrupted' | 'missing';

export interface ScheduledExecutionFact {
  readonly state: ScheduledExecutionState;
  readonly runId: string | null;
  readonly pendingCommand?: ScheduledCommand;
}

export interface ScheduledCommandPort {
  /** 项目放脚本的目录：登记的本地文件夹，没有登记时用 Linnya 保留的目录（没有就建）。登记的文件夹打不开时没有结果。 */
  scriptFolder(projectId: string): Promise<{ readonly path: string; readonly source: 'project' | 'linnya' } | undefined>;
  /** 保存时按启动前的同一套检查核对目录、程序和入口，并把相对目录固定为绝对目录。 */
  bind(projectId: string, command: ScheduledCommand): Promise<
    | { readonly ok: true; readonly command: ScheduledCommand }
    | { readonly ok: false; readonly code: 'directory_unavailable' | 'program_unavailable' | 'entry_unavailable'; readonly message: string; readonly path?: string }
  >;
  /** 核对命令是否满足目录监听资格（标准权限、无固定风险、项目本机根下一级真实子目录、入口必填且在 cwd 外）。 */
  checkWatchEligibility?(input: {
    readonly projectId: string;
    readonly command: ScheduledCommand;
    readonly permission: ScheduledTaskRecord['permission_level'];
  }): Promise<ScheduledCommandWatchEligibility>;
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
  /** 用户 Agent 的当前定义；已删除或找不到时为 null。 */
  readonly customAgent: (agentId: string) => { readonly fixedModelId: string | null } | null;
  readonly execution: ScheduledTaskExecutionPort;
  readonly command?: ScheduledCommandPort;
  readonly folderWatch?: FolderWatchPort;
  /** 仅用于测试调整合并/节流窗口；生产默认 1s 安静、5s 最长、60s 最短间隔。 */
  readonly folderWatchTimings?: Partial<FolderWatchTimings>;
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
