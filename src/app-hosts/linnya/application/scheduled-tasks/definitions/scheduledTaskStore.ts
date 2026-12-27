import type { CommandPermissionLevel, DataEntryDelivery } from '@app/schemas';
import type {
  ScheduledCommand, ScheduledCommandResult, ScheduledTaskAgent, ScheduledTaskCreateRequest, ScheduledTaskRunReason, ScheduledTaskRunStatus, ScheduledTaskRunTrigger,
} from '@app/schemas/scheduled-tasks';
import type { CompiledSchedule } from '../functions/scheduleTime';

export type SchedulePause = 'user' | 'failures' | 'unviewed' | 'one_shot_done';
export type ScheduledRunStage = Exclude<ScheduledTaskRunStatus, 'running' | 'awaiting_approval'> | 'admitted';

export interface TaskChangeActor {
  readonly conversationId: string;
  readonly rootRunId: string;
  /** 它最高能给任务用到的档位。 */
  readonly permission: CommandPermissionLevel;
  /** 从 Linnya 外面的终端发起，没有用户当场批准。 */
  readonly external: boolean;
}

export interface ScheduledTaskRecord extends Pick<ScheduledTaskCreateRequest,
  'project_id' | 'name' | 'schedule' | 'missed_policy' | 'permission_level'> {
  command?: ScheduledCommand;
  prompt: string;
  agent: ScheduledTaskAgent;
  model_config_id: string | null;
  id: string;
  clock: CompiledSchedule;
  enabled: boolean;
  paused_reason: SchedulePause | null;
  /** 外部调用方新建或改过，用户还没有启用。 */
  awaiting_user_enable: boolean;
  /** 是否在周期脚本工作目录变化时额外触发运行。 */
  watch_folder: boolean;
  consecutive_failures: number;
  last_viewed_at: number | null;
  unviewed_since_at: number;
  checked_through_at: number;
  checked_timezone: string | null;
  checked_timezone_offset: number | null;
  latest_checked_at: number;
  schedule_generation: number;
  created_by_kind: 'user' | 'agent';
  created_conversation_id: string | null;
  created_run_id: string | null;
  updated_run_id: string | null;
  created_at: number;
  updated_at: number;
  revision: number;
  deleted_at: number | null;
}

export interface ScheduledRunRecord {
  id: string;
  task_id: string;
  planned_at: number;
  planned_local: string | null;
  time_zone: string | null;
  trigger: ScheduledTaskRunTrigger;
  status: ScheduledRunStage;
  reason: ScheduledTaskRunReason | null;
  skipped_count: number;
  conversation_id: string | null;
  run_id: string | null;
  permission_level: CommandPermissionLevel;
  /** 用户批准后只在这一次放宽时的原档位。 */
  permission_raised_from: CommandPermissionLevel | null;
  model_config_id: string | null;
  schedule_generation: number;
  started_at: number | null;
  ended_at: number | null;
  unread_since_at: number | null;
  viewed_at: number | null;
  approval_notified_at: number | null;
  approval_pending: 0 | 1;
  command_result?: ScheduledCommandResult;
  deliveries?: DataEntryDelivery[];
}

export interface ScheduledTaskStore {
  transaction<T>(work: () => T): T;
  list(projectId?: string): ScheduledTaskRecord[];
  read(id: string): ScheduledTaskRecord | undefined;
  write(task: ScheduledTaskRecord): void;
  writeCheck(taskId: string, through: number, timezone: string, offset: number): void;
  latestClockEvidence(): number | null;
  recordChange(task: ScheduledTaskRecord, actor: TaskChangeActor, action: 'created' | 'updated'): void;
  listChanges(conversation: string, rootRunIds: readonly string[]): Array<{
    task_id: string; task_name: string; action: 'created' | 'updated'; permission: CommandPermissionLevel;
  }>;
  conversationTitle(id: string): string | null;
  writeRun(run: ScheduledRunRecord): boolean;
  claimRun(run: ScheduledRunRecord): boolean;
  readRuns(taskId: string, limit: number, before?: number): ScheduledRunRecord[];
  pendingRuns(): ScheduledRunRecord[];
  readRunAt(taskId: string, plannedAt: number): ScheduledRunRecord | undefined;
  hasLocalOccurrence(taskId: string, plannedLocal: string): boolean;
  hasConsumedOneShot(taskId: string, generation: number): boolean;
  readRunForConversation(conversationId: string): ScheduledRunRecord | undefined;
  lastFolderRunAt(taskId: string): number | null;
  runFacts(taskId: string): { run_count: number; unread_count: number };
  firstUnreadAt(taskId: string): number | null;
  /** 时钟曾跑到未来时写下的未读起点、查看时刻压回现在，14 天未看计时从现在算。 */
  clampFutureClockMarks(now: number): boolean;
  anchorUnreadCompletions(now: number): boolean;
  clearHistory(taskId: string): void;
  removeRun(id: string): void;
}
