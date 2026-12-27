import { z } from 'zod';
import { DataEntryDeliverySchema } from './data-entry';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { CommandPermissionLevelSchema } from './commands/commandPermission';
import { CustomAgentRuntimeIdSchema } from './conversation/mentioned-agents';
import { formatScheduledDate, type HistoryTimeOptions } from './history-time';

/**
 * 定时任务：用户或 Agent 让 Linnya 在指定时间或按周期自动做一件事，结果留在项目里。
 *
 * 任务、运行记录、定时器和 `linnya schedules` CLI 都由 App Server 持有；Renderer 只经下面的
 * channel 读写，不自己计算下次运行时间或判断名额。时间表按电脑当前时区的钟点解释（换时区后
 * “每天 9 点”跟着当地 9 点），时刻字段一律是 epoch 毫秒。
 */

// ---- Renderer → App Server（backend renderer request registry） ----
export const SCHEDULED_TASKS_LIST_CHANNEL = 'scheduled-tasks:list' as const;
export const SCHEDULED_TASKS_RUNS_CHANNEL = 'scheduled-tasks:runs' as const;
export const SCHEDULED_TASKS_CREATE_CHANNEL = 'scheduled-tasks:create' as const;
export const SCHEDULED_TASKS_UPDATE_CHANNEL = 'scheduled-tasks:update' as const;
export const SCHEDULED_TASKS_SET_ENABLED_CHANNEL = 'scheduled-tasks:set-enabled' as const;
export const SCHEDULED_TASKS_RUN_NOW_CHANNEL = 'scheduled-tasks:run-now' as const;
export const SCHEDULED_TASKS_COMMAND_CONTROL_CHANNEL = 'scheduled-tasks:command-control' as const;
export const SCHEDULED_TASKS_DELETE_CHANNEL = 'scheduled-tasks:delete' as const;
export const SCHEDULED_TASKS_MARK_VIEWED_CHANNEL = 'scheduled-tasks:mark-viewed' as const;
export const SCHEDULED_TASKS_PREVIEW_SCHEDULE_CHANNEL = 'scheduled-tasks:preview-schedule' as const;
export const SCHEDULED_TASKS_SETTINGS_GET_CHANNEL = 'scheduled-tasks:settings-get' as const;
export const SCHEDULED_TASKS_SETTINGS_SET_CHANNEL = 'scheduled-tasks:settings-set' as const;
/** 回答末尾卡片：这一轮的根运行建了或改了哪些任务。 */
export const CONVERSATION_RUN_SCHEDULED_TASKS_CHANNEL = 'conversation-run-scheduled-tasks:list' as const;

// ---- App Server → Renderer 推送 ----
/** 任务或运行记录变了（含状态、未读、名额）；Renderer 收到后重新读取，推送本身不带数据。 */
export const SCHEDULED_TASKS_CHANGED_CHANNEL = 'scheduled-tasks:changed' as const;
/**
 * Main 把 `ScheduledTaskNotification` 转给 Renderer，第二个参数 `open`：
 * false 是窗口在前台时的应用内提示；true 是用户点了系统通知，要打开对应的对话或任务。
 */
export const SCHEDULED_TASKS_NOTIFY_CHANNEL = 'scheduled-tasks:notify' as const;

// ---- 产品限制 ----
/** 任意相邻两次运行的最短间隔；界面、CLI 与自定义 cron 共用。 */
export const SCHEDULED_TASK_MIN_INTERVAL_MS = 60 * 60 * 1000;
export const SCHEDULED_COMMAND_MIN_INTERVAL_MS = 5 * 60 * 1000;
/** 错过的运行只补最近一次，且计划时刻在这个窗口内。 */
export const SCHEDULED_TASK_CATCH_UP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** 定时器检查延迟在此范围内不算错过。 */
export const SCHEDULED_TASK_MISSED_TOLERANCE_MS = 2 * 60 * 1000;
/** 连续失败这么多次自动暂停。 */
export const SCHEDULED_TASK_FAILURE_PAUSE_COUNT = 3;
/** 这么久没打开过该任务的结果，自动暂停。 */
export const SCHEDULED_TASK_UNVIEWED_PAUSE_MS = 14 * 24 * 60 * 60 * 1000;
export const SCHEDULED_TASK_CONCURRENCY_MIN = 1;
export const SCHEDULED_TASK_CONCURRENCY_MAX = 5;
export const SCHEDULED_TASK_CONCURRENCY_DEFAULT = 5;
export const SCHEDULED_TASK_NAME_MAX_CHARS = 80;
export const SCHEDULED_TASK_PROMPT_MAX_CHARS = 20_000;
/** 每小时预设允许的间隔小时数。 */
export const SCHEDULED_TASK_HOURLY_INTERVALS = [1, 2, 3, 4, 6, 8, 12] as const;

const Id = TrimmedStringSchema;
const EpochMs = NonNegativeIntegerSchema;
/** 本地钟点，24 小时制。 */
const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);
/** 本地日期。 */
const LocalDateSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u);
/** ISO 星期：1 是周一，7 是周日。 */
const IsoWeekdaySchema = z.number().int().min(1).max(7);

/**
 * 时间表。预设与界面的七个选项一一对应；除 `once` 外都由 App Server 编译成 5 段 cron 计算。
 * 结构合法不代表可保存：最短间隔等规则由 App Server 统一判断（见 preview-schedule）。
 */
export const ScheduledTaskScheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('once'), date: LocalDateSchema, time: LocalTimeSchema }).strict(),
  z.object({
    kind: z.literal('hourly'),
    every_hours: z.union([
      z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12),
    ]),
    minute: NonNegativeIntegerSchema.max(59),
  }).strict(),
  z.object({ kind: z.literal('daily'), time: LocalTimeSchema }).strict(),
  z.object({ kind: z.literal('weekdays'), time: LocalTimeSchema }).strict(),
  z.object({
    kind: z.literal('weekly'),
    /** 升序、不重复，至少一天。 */
    weekdays: z.array(IsoWeekdaySchema).min(1).max(7),
    time: LocalTimeSchema,
  }).strict(),
  z.object({
    kind: z.literal('monthly'),
    /** 只给 1–28 号和最后一天，避免“31 号”在小月不跑。 */
    day: z.union([z.number().int().min(1).max(28), z.literal('last')]),
    time: LocalTimeSchema,
  }).strict(),
  z.object({ kind: z.literal('cron'), expression: TrimmedStringSchema.max(120) }).strict(),
]);

/** 定时运行可选的 Agent；内置两种与用户 Agent 的运行时身份 `custom:<编号>`。 */
export const ScheduledTaskAgentSchema = z.union([
  z.enum(['default', 'research']),
  CustomAgentRuntimeIdSchema,
]);
/** 错过的运行：补最近一次（7 天内），或直接跳过。 */
export const ScheduledTaskMissedPolicySchema = z.enum(['run_latest', 'skip']);

/** 任务当前状态，由 App Server 从任务记录、运行注册表和执行状态合成。 */
export const ScheduledTaskStateSchema = z.enum([
  /** 已启用，等下次到点。 */
  'scheduled',
  'running',
  /** 到点了，名额满，排队中。 */
  'queued',
  /** 有一次运行在等命令审批；后续到点会跳过。 */
  'awaiting_approval',
  /** 外部调用方新建了任务、改了运行内容，或给跑完的一次性任务换了时间，等用户启用。 */
  'awaiting_enable',
  /** 用户暂停。 */
  'paused',
  /** 连续失败自动暂停。 */
  'paused_after_failures',
  /** 长期没看结果自动暂停。 */
  'paused_unviewed',
  /** 指定的用户 Agent 已删除；Agent 恢复后任务自动恢复。 */
  'paused_agent_deleted',
  /** 一次性任务已经跑过，自动停用。 */
  'finished',
]);

export const ScheduledTaskSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }).strict(),
  z.object({
    kind: z.literal('agent'),
    conversation_id: Id,
    /** 来源对话已删除时为 null。 */
    conversation_title: z.string().nullable(),
    run_id: Id,
  }).strict(),
]);

export const ScheduledTaskRunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'skipped',
  /** 退出 App、用户停止等外部原因中断；不计入连续失败。 */
  'interrupted',
  /** 排队中被同一任务的下一次取代。 */
  'superseded',
]);

/** 跳过、失败或中断的原因；界面按原因给文案。 */
export const ScheduledTaskRunReasonSchema = z.enum([
  /** App 没开或电脑睡眠时到点。 */
  'app_not_running',
  'previous_still_running',
  'previous_awaiting_approval',
  /** 任务设为“错过就跳过”。 */
  'missed_policy_skip',
  /** 超出 7 天补跑窗口，或不是最近一次。 */
  'outside_catch_up_window',
  'model_unavailable',
  /** 指定的用户 Agent 已删除或找不到。 */
  'agent_unavailable',
  /** Agent 运行以失败结束。 */
  'run_failed',
  'app_quit',
  'stopped_by_user',
  'task_deleted',
  'project_deleted',
]);

export const ScheduledTaskRunTriggerSchema = z.enum(['schedule', 'catch_up', 'manual', 'folder_change']);

/** 周期脚本目录监听的当前状态；仅描述额外目录触发，不改变原有定时计划。 */
export const ScheduledTaskWatchReasonSchema = z.enum([
  'command_required',
  'recurring_required',
  'standard_required',
  'entry_required',
  'scheduler_disabled',
  'awaiting_enable',
  'paused_failures',
  'paused_unviewed',
  'finished',
  'paused',
  'scheduler_stopped',
  'clock_anomaly',
  'host_unavailable',
  'observer_unavailable',
  'project_folder_required',
  'directory_unavailable',
  'program_unavailable',
  'entry_unavailable',
  'real_subdirectory_required',
  'entry_inside_input',
  'entry_symlink',
  'program_inside_input',
  'program_symlink',
  'approval_required',
]);
export type ScheduledTaskWatchReason = z.infer<typeof ScheduledTaskWatchReasonSchema>;

export const ScheduledTaskWatchStatusSchema = z.enum([
  /** 未开启目录监听。 */
  'off',
  /** 正在监听目录变化。 */
  'watching',
  /** 已收到变化，正等待合并窗口、最小间隔或当前运行结束。 */
  'pending',
  /** 开启了监听，但当前不满足资格规则或目录监听已失效。 */
  'unavailable',
  /** 开启了监听，但因调度关闭、任务暂停或时钟异常暂未激活。 */
  'inactive',
]);

const ProcessArgument = z.string().refine(value => !value.includes('\0'), 'Invalid process argument');
const ProcessPath = TrimmedStringSchema.pipe(ProcessArgument);

/** 本机程序和参数分别传递。入口及相对路径以创建时选定的物理目录为准。 */
export const ScheduledCommandSchema = z.object({
  program: ProcessPath,
  entry: ProcessPath.optional(),
  cwd: ProcessPath,
  args: z.array(ProcessArgument),
  timeout_seconds: z.number().int().min(1).max(600),
}).strict();
export type ScheduledCommand = z.infer<typeof ScheduledCommandSchema>;

export const ScheduledCommandResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('cleanup_failed'), tree_empty: z.boolean(), resources_released: z.boolean(), started: z.boolean(),
    stop_cause: z.enum(['timed_out', 'interrupted', 'output_limit_exceeded']).optional(),
    exit_code: z.number().int().nullable().optional(), signal: z.string().nullable().optional(),
  }),
  z.object({ kind: z.literal('exited'), exit_code: z.number().int(), stderr: z.string().max(2048).optional() }).strict(),
  /** 脚本自己崩溃，或被系统、别的程序结束。由 Linnya 停下的记 interrupted、timed_out 或 output_limit_exceeded。 */
  z.object({ kind: z.literal('killed_by_signal'), signal: NonEmptyStringSchema.max(32), stderr: z.string().max(2048).optional() }).strict(),
  z.object({ kind: z.enum([
    'directory_unavailable', 'program_unavailable', 'entry_unavailable',
    /** 命令权限策略直接不允许，没有问过用户。 */
    'permission_denied',
    /** 用户拒绝了这次审批，脚本没有启动。 */
    'approval_rejected',
    'timed_out', 'output_limit_exceeded', 'launch_failed', 'observation_failed', 'interrupted',
  ]) }).strict(),
]);
export type ScheduledCommandResult = z.infer<typeof ScheduledCommandResultSchema>;

export const ScheduledTaskRunSchema = z.object({
  id: Id,
  task_id: Id,
  /** 计划时刻；手动运行为点击时刻。 */
  planned_at: EpochMs,
  /** 旧记录和手动运行可能没有本地计划分钟。 */
  planned_local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u).optional(),
  time_zone: NonEmptyStringSchema.optional(),
  trigger: ScheduledTaskRunTriggerSchema,
  status: ScheduledTaskRunStatusSchema,
  reason: ScheduledTaskRunReasonSchema.nullable(),
  /** 多次错过合并成一行时的次数；普通记录为 1。 */
  skipped_count: z.number().int().min(1),
  /** 本地命令等待批准时为 null，批准后从启动脚本时算起；等待中被拒绝或停止的一直为 null。 */
  started_at: EpochMs.nullable(),
  ended_at: EpochMs.nullable(),
  /** 对话已删除或这次没有开跑时为 null。 */
  conversation_id: Id.nullable(),
  run_id: Id.nullable(),
  /** 这次实际使用的档位与模型（运行历史要标明）。 */
  permission_level: CommandPermissionLevelSchema,
  /** 用户批准后只在这一次放宽了权限时，写明原来的档位；任务自己的权限不变。 */
  permission_raised_from: CommandPermissionLevelSchema.optional(),
  model_config_id: Id.nullable(),
  /** 这次运行（含子运行）用掉的 token；没开跑或账本没有记录时为 null。 */
  total_tokens: NonNegativeIntegerSchema.nullable(),
  /** 完成后还没打开过这次的对话。 */
  unread: z.boolean(),
  command_result: ScheduledCommandResultSchema.optional(),
  deliveries: z.array(DataEntryDeliverySchema).optional(),
  pending_command: ScheduledCommandSchema.optional(),
}).strict();

export const ScheduledTaskSchema = z.object({
  id: Id,
  project_id: Id,
  name: NonEmptyStringSchema.max(SCHEDULED_TASK_NAME_MAX_CHARS),
  prompt: z.string().max(SCHEDULED_TASK_PROMPT_MAX_CHARS),
  command: ScheduledCommandSchema.optional(),
  agent: ScheduledTaskAgentSchema,
  /** null：每次运行时取设置里的默认模型。 */
  model_config_id: Id.nullable(),
  /** 指定的模型已被删除或不可用；运行会记失败，不悄悄换模型。 */
  model_unavailable: z.boolean(),
  /** 指定的用户 Agent 已删除；任务停用，恢复后自动继续。 */
  agent_unavailable: z.boolean(),
  schedule: ScheduledTaskScheduleSchema,
  missed_policy: ScheduledTaskMissedPolicySchema,
  permission_level: CommandPermissionLevelSchema,
  /** 是否按计划自动运行。手动运行期间 `state` 写的是运行进度，暂停的任务这里仍是 false。 */
  enabled: z.boolean(),
  state: ScheduledTaskStateSchema,
  /** 暂停、已结束时为 null。 */
  next_run_at: EpochMs.nullable(),
  last_run: ScheduledTaskRunSchema.nullable(),
  consecutive_failures: NonNegativeIntegerSchema,
  /** 完成后还没打开过的运行次数。 */
  unread_count: NonNegativeIntegerSchema,
  run_count: NonNegativeIntegerSchema,
  /** 这个任务的定时对话占用的存储；没测过为 null。 */
  storage_bytes: NonNegativeIntegerSchema.nullable(),
  source: ScheduledTaskSourceSchema,
  created_at: EpochMs,
  updated_at: EpochMs,
  /** 乐观并发：修改时带上读到的值。 */
  revision: NonNegativeIntegerSchema,
  /** 是否在周期脚本的工作目录发生变化时额外运行。 */
  watch_folder: z.boolean().optional(),
  /** 目录监听的当前状态；仅命令任务提供。 */
  watch_status: ScheduledTaskWatchStatusSchema.optional(),
  /** 目录监听不可用或未激活时的简明原因。 */
  watch_reason: ScheduledTaskWatchReasonSchema.optional(),
}).strict().refine(task => (task.command
  ? task.model_config_id === null && task.prompt === ''
  : task.prompt.length > 0 && task.watch_folder !== true), 'Expected either a local command or an Agent prompt');

export const ScheduledTaskSettingsSchema = z.object({
  max_concurrent_runs: z.number().int().min(SCHEDULED_TASK_CONCURRENCY_MIN).max(SCHEDULED_TASK_CONCURRENCY_MAX),
  /** Renderer 同步设置里的主模型，让无界面 App Server 也可使用。 */
  default_model_config_id: Id.nullable().optional(),
}).strict();

// ---- 请求与结果 ----

export const ScheduledTasksListRequestSchema = z.object({
  /** 省略时列出全部项目；给出时只列这个项目（项目视图下面的“其他项目”另取全部再分组）。 */
  project_id: Id.optional(),
}).strict();
export const ScheduledTasksListResultSchema = z.object({
  /** 按项目、再按下次运行时间排序；暂停与已结束的排在各项目末尾。 */
  tasks: z.array(ScheduledTaskSchema),
  settings: ScheduledTaskSettingsSchema,
  /** 正在运行的定时运行数（不含等审批的），与 `settings.max_concurrent_runs` 对比显示名额。 */
  running_count: NonNegativeIntegerSchema,
  /** 开发环境默认关闭定时器；关闭时界面说明到点不会运行。 */
  scheduler_enabled: z.boolean(),
  clock_anomaly: z.object({ now: EpochMs, expected_after: EpochMs }).strict().optional(),
}).strict();

export const ScheduledTaskRunsRequestSchema = z.object({
  task_id: Id,
  /** 取计划时刻早于它的记录，用于向前翻页。 */
  before_planned_at: EpochMs.optional(),
  limit: z.number().int().min(1).max(100).default(20),
}).strict();
export const ScheduledTaskRunsResultSchema = z.object({
  /** 计划时刻倒序。 */
  runs: z.array(ScheduledTaskRunSchema),
  has_more: z.boolean(),
}).strict();

const ScheduledTaskEditableFields = {
  name: TrimmedStringSchema.max(SCHEDULED_TASK_NAME_MAX_CHARS),
  prompt: TrimmedStringSchema.max(SCHEDULED_TASK_PROMPT_MAX_CHARS),
  agent: ScheduledTaskAgentSchema,
  model_config_id: Id.nullable(),
  schedule: ScheduledTaskScheduleSchema,
  missed_policy: ScheduledTaskMissedPolicySchema,
  permission_level: CommandPermissionLevelSchema,
};

export const ScheduledAgentTaskInputSchema = z.object({ project_id: Id, ...ScheduledTaskEditableFields }).strict();
export const ScheduledCommandTaskInputSchema = ScheduledAgentTaskInputSchema.pick({
  project_id: true, name: true, schedule: true, missed_policy: true, permission_level: true,
}).extend({ command: ScheduledCommandSchema, watch_folder: z.boolean().optional() }).strict();
export const ScheduledTaskCreateRequestSchema = z.union([ScheduledAgentTaskInputSchema, ScheduledCommandTaskInputSchema]);

/** 修改从下一次运行生效；正在运行的这次按原设置跑完。 */
export const ScheduledTaskUpdateRequestSchema = z.object({
  task_id: Id,
  expected_revision: NonNegativeIntegerSchema,
  name: ScheduledTaskEditableFields.name.optional(),
  prompt: ScheduledTaskEditableFields.prompt.optional(),
  command: ScheduledCommandSchema.optional(),
  watch_folder: z.boolean().optional(),
  agent: ScheduledTaskEditableFields.agent.optional(),
  model_config_id: ScheduledTaskEditableFields.model_config_id.optional(),
  schedule: ScheduledTaskEditableFields.schedule.optional(),
  missed_policy: ScheduledTaskEditableFields.missed_policy.optional(),
  permission_level: ScheduledTaskEditableFields.permission_level.optional(),
}).strict();

/** 启用或暂停；恢复时清掉连续失败计数，从下一次计划时刻算起，暂停期间错过的不补。 */
export const ScheduledTaskSetEnabledRequestSchema = z.object({
  task_id: Id,
  enabled: z.boolean(),
}).strict();

/** 立即运行一次：占名额，名额满时排到队首。 */
export const ScheduledTaskRunNowRequestSchema = z.object({ task_id: Id }).strict();

/** 只操作这一条运行，审批不授予下一次执行。 */
export const ScheduledCommandControlSchema = z.object({
  task_id: Id,
  run_id: Id,
  action: z.enum(['allow_once', 'reject', 'stop']),
}).strict();
export type ScheduledCommandControl = z.infer<typeof ScheduledCommandControlSchema>;

/** 删除只能由用户在界面上做；对话保留。 */
export const ScheduledTaskDeleteRequestSchema = z.object({
  task_id: Id,
  /** 同时停止正在运行的那次。 */
  stop_running: z.boolean(),
}).strict();

/** 打开定时对话时上报，清该次未读并刷新“最近查看”（驱动 14 天自动暂停）。 */
export const ScheduledTaskMarkViewedRequestSchema = z.object({ conversation_id: Id }).strict();

export const ScheduledTaskScheduleErrorCodeSchema = z.enum([
  'invalid_expression',
  'too_frequent',
  /** 一次性时间已过去。 */
  'in_the_past',
  /** cron 在可预见的时间内不会触发（如 2 月 30 日）。 */
  'never_runs',
]);

/** 月历一次最多问这么多天：一个月的页面，留出前后几天。 */
export const SCHEDULED_TASK_RUN_DAYS_MAX_RANGE = 45;
/** 一段本地日期，两端都算在内。 */
export const ScheduledTaskRunDaysRangeSchema = z.object({ from: LocalDateSchema, to: LocalDateSchema }).strict()
  .refine(({ from, to }) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    return days >= 1 && days <= SCHEDULED_TASK_RUN_DAYS_MAX_RANGE;
  }, `range must cover 1 to ${SCHEDULED_TASK_RUN_DAYS_MAX_RANGE} days`);

export const ScheduledTaskPreviewScheduleRequestSchema = z.object({
  execution: z.enum(['agent', 'command']).optional(),
  schedule: ScheduledTaskScheduleSchema,
  /** 另外要这段日期里会运行的日子，供月历标注；不传就不算。 */
  run_days_in: ScheduledTaskRunDaysRangeSchema.optional(),
}).strict();
export const ScheduledTaskPreviewScheduleResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** 接下来最多 3 次。 */
    next_runs: z.array(EpochMs).max(3),
    /** 请求了 `run_days_in` 才有：其中从现在起会运行的本地日期，升序。 */
    run_days: z.array(LocalDateSchema).max(SCHEDULED_TASK_RUN_DAYS_MAX_RANGE).optional(),
  }).strict(),
  z.object({
    ok: z.literal(false),
    code: ScheduledTaskScheduleErrorCodeSchema,
    /** 给用户看的一句话。 */
    message: NonEmptyStringSchema,
  }).strict(),
]);

export const ScheduledTaskMutationErrorCodeSchema = z.enum([
  'task_not_found',
  'project_not_found',
  'revision_conflict',
  'invalid_execution',
  // 保存本地命令时按启动前的检查核对，没通过的原因与运行结果用同一组名字。
  'directory_unavailable',
  'program_unavailable',
  'entry_unavailable',
  'invalid_schedule',
  'model_unavailable',
  'agent_unavailable',
]);

export const ScheduledTaskMutationResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), task: ScheduledTaskSchema }).strict(),
  z.object({
    ok: z.literal(false),
    code: ScheduledTaskMutationErrorCodeSchema,
    message: NonEmptyStringSchema,
    /** 工作目录或脚本不可用时，实际查找的位置。项目没绑定文件夹时，用户只能从这里知道脚本该放哪。 */
    path: NonEmptyStringSchema.optional(),
  }).strict(),
]);

export const ScheduledTaskDeleteResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), stopped_runs: NonNegativeIntegerSchema }).strict(),
  z.object({ ok: z.literal(false), code: z.literal('task_not_found'), message: NonEmptyStringSchema }).strict(),
]);

export const ScheduledTaskSettingsSetRequestSchema = ScheduledTaskSettingsSchema.partial().refine(
  request => request.max_concurrent_runs !== undefined || request.default_model_config_id !== undefined,
  'Provide a setting to change.',
);
export type ScheduledTaskSettingsSetRequest = z.infer<typeof ScheduledTaskSettingsSetRequestSchema>;

// ---- 回答末尾卡片 ----

export const ConversationRunScheduledTasksRequestSchema = z.object({
  conversation_id: Id,
  root_run_ids: z.array(Id).min(1).max(20),
}).strict();
export const ConversationRunScheduledTaskSchema = z.object({
  /** 已被用户删除时为 null，卡片只显示名称。 */
  task: ScheduledTaskSchema.nullable(),
  task_id: Id,
  task_name: NonEmptyStringSchema,
  /** 同一轮先建后改记为 created。 */
  action: z.enum(['created', 'updated']),
  /** 档位高于这一轮对话的档位（卡片显著警告）。 */
  above_conversation_permission: z.boolean(),
}).strict();
export const ConversationRunScheduledTasksSchema = z.object({
  tasks: z.array(ConversationRunScheduledTaskSchema),
}).strict();

// ---- 对话列表折叠 ----

export { ScheduledConversationFoldSchema, type ScheduledConversationFold } from './conversation/scheduled-fold';

// ---- 通知（App Server → Electron Main） ----

/**
 * Main 决定呈现：窗口在前台用应用内提示，否则发系统通知；点击打开对应对话或任务视图。
 * 启动时补跑多个任务合并成一条 `catch_up`。
 */
export const ScheduledTaskNotificationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('completed'), task_id: Id, task_name: NonEmptyStringSchema, conversation_id: Id }).strict(),
  z.object({ kind: z.literal('awaiting_approval'), task_id: Id, task_name: NonEmptyStringSchema,
    /** 命令任务没有对话，点击打开任务详情处理。 */
    conversation_id: Id.nullable(),
    /** 重启后原审批已失效；点击仍打开原对话或任务。 */
    interrupted: z.literal(true).optional(),
  }).strict(),
  z.object({
    kind: z.literal('failed'),
    task_id: Id,
    task_name: NonEmptyStringSchema,
    conversation_id: Id.nullable(),
    reason: ScheduledTaskRunReasonSchema,
    /** 本地命令的结果，提示直接写出原因；Agent 任务没有。 */
    command_result: ScheduledCommandResultSchema.optional(),
  }).strict(),
  z.object({
    kind: z.literal('auto_paused'),
    task_id: Id,
    task_name: NonEmptyStringSchema,
    cause: z.enum(['failures', 'unviewed']),
  }).strict(),
  /** 外部 Agent 新建了任务，或改了它运行的内容，要等用户启用。用户启用前再改不重复通知。 */
  z.object({ kind: z.literal('awaiting_enable'), task_id: Id, task_name: NonEmptyStringSchema }).strict(),
  z.object({ kind: z.literal('catch_up'), task_count: z.number().int().min(2) }).strict(),
]);

// ---- 本地命令结果的一句话说法 ----

type CommandResultWords = Readonly<Record<Exclude<ScheduledCommandResult['kind'], 'exited' | 'killed_by_signal' | 'cleanup_failed'>, string>> & {
  readonly succeeded: string;
  readonly exited: (code: number) => string;
  readonly killedBySignal: (signal: string) => string;
};

const COMMAND_RESULT_ZH: CommandResultWords = {
  succeeded: '进程已正常退出（退出码 0）',
  exited: code => `进程退出码 ${code}`,
  killedBySignal: signal => `进程异常终止（${signal}）`,
  directory_unavailable: '工作目录不可用',
  program_unavailable: '程序不可用',
  entry_unavailable: '入口脚本不可用',
  permission_denied: '权限被拒绝',
  approval_rejected: '你已拒绝此次运行',
  timed_out: '执行超时',
  output_limit_exceeded: '输出超出上限',
  launch_failed: '启动失败',
  observation_failed: '进程已结束，无法确认执行结果',
  interrupted: '进程已中断',
};

const COMMAND_RESULT_EN: CommandResultWords = {
  succeeded: 'Process exited cleanly (code 0)',
  exited: code => `Process exited with code ${code}`,
  killedBySignal: signal => `Process ended abnormally (${signal})`,
  directory_unavailable: 'Working directory unavailable',
  program_unavailable: 'Program unavailable',
  entry_unavailable: 'Entry script unavailable',
  permission_denied: 'Permission denied',
  approval_rejected: 'You rejected this run',
  timed_out: 'Timed out',
  output_limit_exceeded: 'Output limit exceeded',
  launch_failed: 'Failed to start',
  observation_failed: 'Process stopped, result unavailable',
  interrupted: 'Process interrupted',
};

/** 本地命令的结果写成一句话，运行记录、应用内提示和系统通知共用。语言规则与 `describeSchedule` 相同。 */
export function describeScheduledCommandResult(result: ScheduledCommandResult, locale: string): string {
  const words = locale.toLowerCase().startsWith('zh') ? COMMAND_RESULT_ZH : COMMAND_RESULT_EN;
  switch (result.kind) {
    case 'cleanup_failed': {
      const chinese = locale.toLowerCase().startsWith('zh');
      const detail = result.tree_empty
        ? (chinese ? '进程已退出，资源释放失败' : 'Process tree stopped, resource release failed')
        : (chinese ? '无法确认子进程已退出，请检查后再运行' : 'Cannot confirm all processes stopped. Check before running again.');
      return result.stop_cause ? `${words[result.stop_cause]} · ${detail}` : detail;
    }
    case 'exited': return result.exit_code === 0 ? words.succeeded : words.exited(result.exit_code);
    case 'killed_by_signal': return words.killedBySignal(result.signal);
    default: return words[result.kind];
  }
}

// ---- 时间表的一句话说法 ----

type PresetSchedule = Exclude<ScheduledTaskSchedule, { kind: 'cron' } | { kind: 'once' }>;

const CRON_NUMBER = /^\d{1,2}$/u;

function readCronNumber(field: string, max: number): number | null {
  if (!CRON_NUMBER.test(field)) return null;
  const value = Number(field);
  return value <= max ? value : null;
}

/** 星期字段：逗号分隔的数字或区间，0 与 7 都是周日。转成升序、不重复的 ISO 星期（1 是周一）。 */
function readCronWeekdays(field: string): number[] | null {
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const [from, to = from] = part.split('-');
    const start = readCronNumber(from ?? '', 7);
    const end = readCronNumber(to, 7);
    if (start === null || end === null || start > end || part.split('-').length > 2) return null;
    for (let day = start; day <= end; day += 1) days.add(day === 0 ? 7 : day);
  }
  return [...days].sort((a, b) => a - b);
}

function readHourlyPreset(minute: number, hour: string): PresetSchedule | null {
  const everyHours = hour === '*' ? 1 : hour.startsWith('*/') ? readCronNumber(hour.slice(2), 23) : null;
  const interval = SCHEDULED_TASK_HOURLY_INTERVALS.find(value => value === everyHours);
  return interval === undefined ? null : { kind: 'hourly', every_hours: interval, minute };
}

function readAtTimePreset(time: string, dayOfMonth: string, weekdayField: string): PresetSchedule | null {
  if (dayOfMonth === '*' && weekdayField === '*') return { kind: 'daily', time };
  if (dayOfMonth === '*') {
    const weekdays = readCronWeekdays(weekdayField);
    if (!weekdays) return null;
    if (weekdays.length === 7) return { kind: 'daily', time };
    if (weekdays.join() === '1,2,3,4,5') return { kind: 'weekdays', time };
    return { kind: 'weekly', weekdays, time };
  }
  if (weekdayField !== '*') return null;
  if (dayOfMonth === 'L') return { kind: 'monthly', day: 'last', time };
  const day = readCronNumber(dayOfMonth, 28);
  return day === null || day === 0 ? null : { kind: 'monthly', day, time };
}

/**
 * 与某个预设完全等价的 cron 认作那个预设：Agent 用 `--cron "0 9 * * 1-5"` 建的任务和界面选的
 * “工作日 09:00”显示、编辑都一样。只认 Host `compileSchedule` 会生成的写法（另接受周日写 7、
 * 前导零和星期列表/区间），日与星期同时限定、步长、名称写法等一律保持自定义。
 */
export function presetFromCron(expression: string): PresetSchedule | null {
  const fields = expression.trim().split(/\s+/u);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dayOfMonth, month, weekdayField] = fields;
  if (month !== '*') return null;
  const minute = readCronNumber(minuteField, 59);
  if (minute === null) return null;

  let preset: PresetSchedule | null;
  if (hourField === '*' || hourField.startsWith('*/')) {
    preset = dayOfMonth === '*' && weekdayField === '*' ? readHourlyPreset(minute, hourField) : null;
  } else {
    const hour = readCronNumber(hourField, 23);
    const time = hour === null ? null : `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    preset = time === null ? null : readAtTimePreset(time, dayOfMonth, weekdayField);
  }
  return preset && ScheduledTaskScheduleSchema.safeParse(preset).success ? preset : null;
}

// 只有整除 60 的 `*/N` 才真是每 N 分钟：`*/45` 实际在 0 分和 45 分运行，仍显示原写法。
function readEveryMinutes(expression: string): number | null {
  const [minute, ...rest] = expression.trim().split(/\s+/u);
  if (rest.length !== 4 || rest.some(field => field !== '*') || !minute.startsWith('*/')) return null;
  const minutes = readCronNumber(minute.slice(2), 59);
  return minutes && 60 % minutes === 0 ? minutes : null;
}

interface ScheduleWords {
  readonly once: (date: string, time: string) => string;
  readonly everyMinutes: (minutes: number) => string;
  readonly hourlyOnTheHour: string;
  readonly hourly: (minute: number) => string;
  readonly everyHoursOnTheHour: (hours: number) => string;
  readonly everyHours: (hours: number, minute: number) => string;
  readonly daily: (time: string) => string;
  readonly weekdays: (time: string) => string;
  readonly weekly: (days: string, time: string) => string;
  readonly monthly: (day: number, time: string) => string;
  readonly monthlyLast: (time: string) => string;
  readonly cron: (expression: string) => string;
  readonly daySeparator: string;
  /** ISO 星期 1–7 的短名，下标 0 是周一。 */
  readonly weekdayNames: readonly string[];
}

const SCHEDULE_ZH: ScheduleWords = {
  once: (date, time) => `${date} ${time}，仅一次`,
  everyMinutes: minutes => `每 ${minutes} 分钟`,
  hourlyOnTheHour: '每小时',
  hourly: minute => `每小时第 ${minute} 分钟`,
  everyHoursOnTheHour: hours => `每 ${hours} 小时`,
  everyHours: (hours, minute) => `每 ${hours} 小时，在第 ${minute} 分钟`,
  daily: time => `每天 ${time}`,
  weekdays: time => `工作日 ${time}`,
  weekly: (days, time) => `每周${days} ${time}`,
  monthly: (day, time) => `每月 ${day} 号 ${time}`,
  monthlyLast: time => `每月最后一天 ${time}`,
  cron: expression => `自定义：${expression}`,
  daySeparator: '、',
  weekdayNames: ['一', '二', '三', '四', '五', '六', '日'],
};

const SCHEDULE_EN: ScheduleWords = {
  once: (date, time) => `${date} at ${time}, once`,
  everyMinutes: minutes => `Every ${minutes} minutes`,
  hourlyOnTheHour: 'Every hour',
  hourly: minute => `Every hour at minute ${minute}`,
  everyHoursOnTheHour: hours => `Every ${hours} hours`,
  everyHours: (hours, minute) => `Every ${hours} hours at minute ${minute}`,
  daily: time => `Every day at ${time}`,
  weekdays: time => `Weekdays at ${time}`,
  weekly: (days, time) => `Every ${days} at ${time}`,
  monthly: (day, time) => `Monthly on day ${day} at ${time}`,
  monthlyLast: time => `Monthly on the last day at ${time}`,
  cron: expression => `Custom: ${expression}`,
  daySeparator: ', ',
  weekdayNames: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

/**
 * 一句话说清时间表，用在定时任务的列表、详情、回答末尾卡片，以及插件里的周期列。
 * 与历史时间同一套语言规则：`locale` 以 zh 开头写中文，其余写英文；钟点是合同里的本地 `HH:MM`，原样显示；
 * 一次性任务的日期按 {@link formatScheduledDate} 写（今年不带年份，所以要 `now`）。
 * 与预设等价的 cron 按预设说（见 {@link presetFromCron}），每 N 分钟的也直接说频率，其余原样写出。
 */
export function describeSchedule(schedule: ScheduledTaskSchedule, options: HistoryTimeOptions): string {
  const words = options.locale.toLowerCase().startsWith('zh') ? SCHEDULE_ZH : SCHEDULE_EN;
  switch (schedule.kind) {
    case 'once': {
      // 合同里的日期是本地日历日，按本机当天零点取时刻再交给计划日期的写法。
      const [year, month, day] = schedule.date.split('-').map(Number);
      return words.once(formatScheduledDate(new Date(year, month - 1, day).getTime(), options), schedule.time);
    }
    case 'hourly':
      // 整点不用写“第 0 分钟”。
      if (schedule.minute === 0) {
        return schedule.every_hours === 1 ? words.hourlyOnTheHour : words.everyHoursOnTheHour(schedule.every_hours);
      }
      return schedule.every_hours === 1
        ? words.hourly(schedule.minute)
        : words.everyHours(schedule.every_hours, schedule.minute);
    case 'daily':
      return words.daily(schedule.time);
    case 'weekdays':
      return words.weekdays(schedule.time);
    case 'weekly':
      return words.weekly(
        [...new Set(schedule.weekdays)].sort((a, b) => a - b)
          .map(day => words.weekdayNames[day - 1])
          .join(words.daySeparator),
        schedule.time,
      );
    case 'monthly':
      return schedule.day === 'last' ? words.monthlyLast(schedule.time) : words.monthly(schedule.day, schedule.time);
    case 'cron': {
      const minutes = readEveryMinutes(schedule.expression);
      if (minutes !== null) return words.everyMinutes(minutes);
      const preset = presetFromCron(schedule.expression);
      return preset ? describeSchedule(preset, options) : words.cron(schedule.expression);
    }
  }
}

export type ScheduledTaskSchedule = z.infer<typeof ScheduledTaskScheduleSchema>;
export type ScheduledTaskAgent = z.infer<typeof ScheduledTaskAgentSchema>;
export type ScheduledTaskMissedPolicy = z.infer<typeof ScheduledTaskMissedPolicySchema>;
export type ScheduledTaskState = z.infer<typeof ScheduledTaskStateSchema>;
export type ScheduledTaskSource = z.infer<typeof ScheduledTaskSourceSchema>;
export type ScheduledTaskRunStatus = z.infer<typeof ScheduledTaskRunStatusSchema>;
export type ScheduledTaskRunReason = z.infer<typeof ScheduledTaskRunReasonSchema>;
export type ScheduledTaskRunTrigger = z.infer<typeof ScheduledTaskRunTriggerSchema>;
export type ScheduledTaskWatchStatus = z.infer<typeof ScheduledTaskWatchStatusSchema>;
export type ScheduledTaskRun = z.infer<typeof ScheduledTaskRunSchema>;
export type ScheduledTask = z.infer<typeof ScheduledTaskSchema>;
export type ScheduledTaskSettings = z.infer<typeof ScheduledTaskSettingsSchema>;
export type ScheduledTasksListRequest = z.infer<typeof ScheduledTasksListRequestSchema>;
export type ScheduledTasksListResult = z.infer<typeof ScheduledTasksListResultSchema>;
export type ScheduledTaskRunsRequest = z.input<typeof ScheduledTaskRunsRequestSchema>;
export type ScheduledTaskRunsResult = z.infer<typeof ScheduledTaskRunsResultSchema>;
export type ScheduledTaskCreateRequest = z.infer<typeof ScheduledTaskCreateRequestSchema>;
export type ScheduledTaskUpdateRequest = z.infer<typeof ScheduledTaskUpdateRequestSchema>;
export type ScheduledTaskSetEnabledRequest = z.infer<typeof ScheduledTaskSetEnabledRequestSchema>;
export type ScheduledTaskRunNowRequest = z.infer<typeof ScheduledTaskRunNowRequestSchema>;
export type ScheduledTaskDeleteRequest = z.infer<typeof ScheduledTaskDeleteRequestSchema>;
export type ScheduledTaskDeleteResult = z.infer<typeof ScheduledTaskDeleteResultSchema>;
export type ScheduledTaskMarkViewedRequest = z.infer<typeof ScheduledTaskMarkViewedRequestSchema>;
export type ScheduledTaskScheduleErrorCode = z.infer<typeof ScheduledTaskScheduleErrorCodeSchema>;
export type ScheduledTaskRunDaysRange = z.infer<typeof ScheduledTaskRunDaysRangeSchema>;
export type ScheduledTaskPreviewScheduleRequest = z.infer<typeof ScheduledTaskPreviewScheduleRequestSchema>;
export type ScheduledTaskPreviewScheduleResult = z.infer<typeof ScheduledTaskPreviewScheduleResultSchema>;
export type ScheduledTaskMutationErrorCode = z.infer<typeof ScheduledTaskMutationErrorCodeSchema>;
export type ScheduledTaskMutationResult = z.infer<typeof ScheduledTaskMutationResultSchema>;
export type ConversationRunScheduledTasksRequest = z.infer<typeof ConversationRunScheduledTasksRequestSchema>;
export type ConversationRunScheduledTask = z.infer<typeof ConversationRunScheduledTaskSchema>;
export type ConversationRunScheduledTasks = z.infer<typeof ConversationRunScheduledTasksSchema>;
export type ScheduledTaskNotification = z.infer<typeof ScheduledTaskNotificationSchema>;
