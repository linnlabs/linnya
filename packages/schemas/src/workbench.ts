import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { z } from 'zod';

import { ConversationActivitySchema } from './conversation-activity';
import { PendingDecisionSchema } from './conversation-decisions';
import { QuestionnaireAnswersSchema, QuestionnaireDataSchema } from './tools/ask';

/**
 * 跨项目总览（界面名“总览”，代码沿用 workbench）的只读汇总，以及在总览里就地处理的几个请求。
 *
 * 每项事实都归原来的 owner：运行归 run registry，审批归 Commands，提问归对话交互，
 * 决策归发起它的对话，任务归贡献它的插件。这里只合并、去重、计数和给出跳转目标，不缓存也不改写。
 * 某个来源读不到时写进 `unavailable`，不能拿 0 或空列表冒充“没有”。
 */

const timestamp = NonNegativeIntegerSchema;

export const WorkbenchSourceSchema = z.enum([
  'runs', 'questions', 'approvals', 'decisions', 'tasks', 'progress', 'schedules', 'inbox',
]);
export type WorkbenchSource = z.infer<typeof WorkbenchSourceSchema>;

/** 当前动作只给事实，怎么说成人话由 Renderer 的工具展示决定。 */
export const WorkbenchRunStepSchema = z.object({
  tool_name: NonEmptyStringSchema,
  /** Shell 等参数看不懂的工具由模型填写的一句说明；没填为 null。 */
  description: NonEmptyStringSchema.nullable(),
  /** 工具动作的对象，例如文档名或搜索词；不含命令原文和完整参数。 */
  target: NonEmptyStringSchema.nullable(),
  started_at: timestamp,
}).strict();
export type WorkbenchRunStep = z.infer<typeof WorkbenchRunStepSchema>;

export const WorkbenchRunSchema = z.object({
  run_id: NonEmptyStringSchema,
  conversation_id: NonEmptyStringSchema,
  conversation_title: z.string().nullable(),
  agent_id: NonEmptyStringSchema.nullable(),
  /** 同一对话里的同步子运行带父运行；独立对话（含被派的）为 null。 */
  parent_run_id: NonEmptyStringSchema.nullable(),
  trigger: z.enum(['user', 'external', 'delegated', 'scheduled']),
  delegated_by: z.object({
    conversation_id: NonEmptyStringSchema, conversation_title: z.string().nullable(),
  }).strict().nullable(),
  activity: ConversationActivitySchema,
  started_at: timestamp,
  step: WorkbenchRunStepSchema.nullable(),
}).strict();
export type WorkbenchRun = z.infer<typeof WorkbenchRunSchema>;

/** 要用户动手的一件事。一条就是一件，计数等于条数。 */
export const WorkbenchNeedSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('question'), id: NonEmptyStringSchema, since: timestamp,
    conversation_id: NonEmptyStringSchema, run_id: NonEmptyStringSchema,
    tool_name: NonEmptyStringSchema,
    /** 问卷给第一题和题数；其他确认给它自己的标题，题数为 null。 */
    title: NonEmptyStringSchema, question_count: PositiveIntegerSchema.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('approval'), id: NonEmptyStringSchema, since: timestamp,
    conversation_id: NonEmptyStringSchema, run_id: NonEmptyStringSchema,
    description: NonEmptyStringSchema.nullable(), reason: NonEmptyStringSchema.nullable(),
  }).strict(),
  z.object({ kind: z.literal('decision'), id: NonEmptyStringSchema, since: timestamp, card: PendingDecisionSchema }).strict(),
  z.object({
    kind: z.literal('task'), id: NonEmptyStringSchema, since: timestamp,
    title: z.string().nullable(),
    cause: z.enum(['review', 'returned']),
    /** 最近一次交付或退回写下的说明。 */
    note: NonEmptyStringSchema.nullable(),
    document_node_id: NonEmptyStringSchema, record_id: NonEmptyStringSchema,
    /** 就地审核时原样带回；期间任务变过就拒绝，不把旧判断用在新内容上。 */
    revision: NonNegativeIntegerSchema,
    /** 最近一次交付的产出文档，只列仍在本项目里的。没有或不是待审核时为空。 */
    deliverables: z.array(z.object({
      document_node_id: NonEmptyStringSchema, title: NonEmptyStringSchema, document_type: NonEmptyStringSchema,
    }).strict()),
  }).strict(),
]);
export type WorkbenchNeed = z.infer<typeof WorkbenchNeedSchema>;

/** 异常提示：告诉用户发生了什么，不计入“需要你”。 */
export const WorkbenchNoticeSchema = z.object({
  kind: z.enum(['run_failed', 'run_interrupted', 'schedule_paused']),
  id: NonEmptyStringSchema,
  at: timestamp,
  title: z.string().nullable(),
  reason: NonEmptyStringSchema.nullable(),
  conversation_id: NonEmptyStringSchema.nullable(),
  scheduled_task_id: NonEmptyStringSchema.nullable(),
}).strict();
export type WorkbenchNotice = z.infer<typeof WorkbenchNoticeSchema>;

export const WorkbenchTaskCountsSchema = z.object({
  triage: NonNegativeIntegerSchema,
  todo: NonNegativeIntegerSchema,
  doing: NonNegativeIntegerSchema,
  review: NonNegativeIntegerSchema,
  done: NonNegativeIntegerSchema,
  /** 状态为空或选项没有类别。单列出来，各项相加才对得上总数。 */
  uncategorized: NonNegativeIntegerSchema,
}).strict();
export type WorkbenchTaskCounts = z.infer<typeof WorkbenchTaskCountsSchema>;

/**
 * 三种给不出任务数的情况必须分开：`no_table` 是项目没设任务表；`plugin_off` 是项目里有任务文件，但提供任务的插件
 * 没启用或没安装，要用户去启用或安装；`unavailable` 是这次没读到，会自己恢复。
 */
export const WorkbenchTasksSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'), counts: WorkbenchTaskCountsSchema, table_count: PositiveIntegerSchema,
    /** 截止日期早于今天、还没完成的。没有截止日期列时为 0。 */
    overdue_count: NonNegativeIntegerSchema,
    /** 今天起三天内（含今天）到期、还没完成的，不含已逾期。 */
    due_soon_count: NonNegativeIntegerSchema,
    /** `since` 之后变为完成、现在仍是完成的。之后只改别的列不算。 */
    completed_count: NonNegativeIntegerSchema,
  }).strict(),
  z.object({ state: z.literal('no_table') }).strict(),
  z.object({ state: z.literal('plugin_off'), plugin_name: NonEmptyStringSchema, installed: z.boolean() }).strict(),
  z.object({ state: z.literal('unavailable') }).strict(),
]);
export type WorkbenchTasks = z.infer<typeof WorkbenchTasksSchema>;

/**
 * 项目现在怎样。由 Agent 更新进展时填写，用户可以改；系统不从任务数推断。
 * 与任务事实并排显示，互不覆盖。
 */
export const WorkbenchProjectHealthSchema = z.enum(['on_track', 'at_risk', 'off_track']);
export type WorkbenchProjectHealth = z.infer<typeof WorkbenchProjectHealthSchema>;

export const WORKBENCH_HEADLINE_MAX_LENGTH = 60;

/** 写状态时两样一起给：只有状态词没有原因，用户看不出为什么。 */
export const WorkbenchProjectStatusInputSchema = z.object({
  health: WorkbenchProjectHealthSchema,
  headline: TrimmedStringSchema.max(WORKBENCH_HEADLINE_MAX_LENGTH).regex(/^[^\r\n]*$/u),
}).strict();
export type WorkbenchProjectStatusInput = z.infer<typeof WorkbenchProjectStatusInputSchema>;

export const WorkbenchProjectStatusSchema = WorkbenchProjectStatusInputSchema.extend({
  updated_at: timestamp,
  updated_by: z.enum(['user', 'agent']),
  /** Agent 写的那段对话；用户写的为 null。 */
  conversation_id: NonEmptyStringSchema.nullable(),
}).strict();
export type WorkbenchProjectStatus = z.infer<typeof WorkbenchProjectStatusSchema>;

/** 项目叙述：选定文档最上面一段。含未确认修订时照样显示最新内容，并说明还有几处没确认。 */
export const WorkbenchProgressSchema = z.object({
  document_node_id: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  /** 这次没读到正文时为 null，空文档是空串；两者不能混为一谈，也不能当成没指定文档。 */
  excerpt_markdown: z.string().nullable(),
  updated_at: timestamp,
  /** 这次没数出来时为 null，不能当成 0。 */
  pending_revision_count: NonNegativeIntegerSchema.nullable(),
}).strict();
export type WorkbenchProgress = z.infer<typeof WorkbenchProgressSchema>;

export const WorkbenchOutputSchema = z.object({
  document_node_id: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  document_type: NonEmptyStringSchema,
  action: z.enum(['created', 'updated']),
  at: timestamp,
  conversation_id: NonEmptyStringSchema.nullable(),
}).strict();
export type WorkbenchOutput = z.infer<typeof WorkbenchOutputSchema>;

/** HTTP 查询只收十进制毫秒，避免空串、数组或科学计数法被隐式转换成合法时间。 */
const queryMillis = z.string().regex(/^\d+$/u).transform(Number).pipe(timestamp.safe());
export const WorkbenchActivityQuerySchema = z.object({ from: queryMillis, to: queryMillis }).strict()
  .refine(({ from, to }) => from < to && to - from <= 31 * 86_400_000);
export type WorkbenchActivityQuery = z.infer<typeof WorkbenchActivityQuerySchema>;

/** 一次运行可能多次停下来等用户。每段保留完整起止，只有仍在工作的段没有终点。 */
export const WorkbenchActivitySegmentSchema = z.object({
  run_id: NonEmptyStringSchema,
  started_at: z.number().nonnegative(),
  ended_at: timestamp.nullable(),
  outcome: z.enum(['running', 'completed', 'waiting', 'interrupted']),
  outputs: z.array(WorkbenchOutputSchema.omit({ at: true, conversation_id: true })),
}).strict().refine(segment => segment.ended_at === null
  ? segment.outcome === 'running' : segment.outcome !== 'running' && segment.started_at <= segment.ended_at);
export type WorkbenchActivitySegment = z.infer<typeof WorkbenchActivitySegmentSchema>;

export const WorkbenchActivitySchema = z.object({
  from: timestamp,
  to: timestamp,
  generated_at: timestamp,
  conversations: z.array(z.object({
    project_id: NonEmptyStringSchema,
    conversation_id: NonEmptyStringSchema,
    conversation_title: z.string().nullable(),
    /** 同一对话可能换过 Agent，取窗口内最近一段的运行身份。 */
    agent_id: NonEmptyStringSchema.nullable(),
    segments: z.array(WorkbenchActivitySegmentSchema),
  }).strict()),
  truncated: z.boolean(),
  /** from 之前最近一次还在工作的时刻。跨过起点的段取 from - 1，仍在工作按读取时刻收口，没有更早的工作为 null。 */
  previous_at: timestamp.nullable(),
  unavailable: z.array(WorkbenchSourceSchema),
}).strict();
export type WorkbenchActivity = z.infer<typeof WorkbenchActivitySchema>;

/** 长范围不逐段返回，按时间格汇总。每种格子各有跨度上限，一次最多约六十格。 */
export const WorkbenchActivityBucketSchema = z.enum(['three_hours', 'day', 'week']);
export type WorkbenchActivityBucket = z.infer<typeof WorkbenchActivityBucketSchema>;
const MAX_BUCKET_DAYS: Readonly<Record<WorkbenchActivityBucket, number>> = { three_hours: 8, day: 32, week: 372 };

export const WorkbenchActivityTotalsQuerySchema = z.object({
  from: queryMillis,
  to: queryMillis,
  bucket: WorkbenchActivityBucketSchema,
  /** 给出时按这个项目里的对话分行，不给时按项目分行。 */
  project_id: NonEmptyStringSchema.optional(),
}).strict().refine(({ from, to, bucket }) => from < to && to - from <= MAX_BUCKET_DAYS[bucket] * 86_400_000);
export type WorkbenchActivityTotalsQuery = z.infer<typeof WorkbenchActivityTotalsQuerySchema>;

export const WORKBENCH_CELL_OUTPUT_LIMIT = 4;

/** 一行在一个时间格里的工作。没有工作也没有产出的格子不返回。 */
export const WorkbenchActivityCellSchema = z.object({
  /** 对应 `edges[index]` 到 `edges[index + 1]`。 */
  index: NonNegativeIntegerSchema,
  /** 各对话工作时间相加，同时进行的会重复计入。 */
  work_ms: z.number().nonnegative(),
  conversation_count: NonNegativeIntegerSchema,
  /** 这一格里改过的不同文档数，`outputs` 只列其中最近几份。 */
  output_count: NonNegativeIntegerSchema,
  outputs: z.array(WorkbenchOutputSchema.pick({ title: true, document_type: true })).max(WORKBENCH_CELL_OUTPUT_LIMIT),
}).strict();
export type WorkbenchActivityCell = z.infer<typeof WorkbenchActivityCellSchema>;

export const WorkbenchActivityRowSchema = z.object({
  /** 项目或对话的身份，取决于查询有没有给 `project_id`。 */
  id: NonEmptyStringSchema,
  title: z.string().nullable(),
  /** 此刻仍在工作。 */
  running: z.boolean(),
  last_worked_at: timestamp,
  work_ms: z.number().nonnegative(),
  conversation_count: NonNegativeIntegerSchema,
  /** 整个范围内的不同文档数，不等于各格相加。 */
  output_count: NonNegativeIntegerSchema,
  cells: z.array(WorkbenchActivityCellSchema),
}).strict();
export type WorkbenchActivityRow = z.infer<typeof WorkbenchActivityRowSchema>;

export const WorkbenchActivityTotalsSchema = z.object({
  from: timestamp,
  to: timestamp,
  generated_at: timestamp,
  /** 时间格的边界，比格数多一个。按本机日历切分，夏令时当天的格子可能长短不一。 */
  edges: z.array(timestamp).min(2),
  rows: z.array(WorkbenchActivityRowSchema),
  /** 有工作的总行数。对话行有上限，超出的只计数。 */
  row_count: NonNegativeIntegerSchema,
  /** from 之前最近一次还在工作的时刻。跨过起点的段取 from - 1，仍在工作按读取时刻收口，没有更早的工作为 null。 */
  previous_at: timestamp.nullable(),
  unavailable: z.array(WorkbenchSourceSchema),
}).strict();
export type WorkbenchActivityTotals = z.infer<typeof WorkbenchActivityTotalsSchema>;

/**
 * 用户处理过的一件事。只列用户本人的动作，主控代答的决策和 Agent 退回的任务不算。
 * 命令审批没有持久的答复记录，不在这里。
 */
export const WorkbenchHandledSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('question'), id: NonEmptyStringSchema, at: timestamp,
    project_id: NonEmptyStringSchema, conversation_id: NonEmptyStringSchema,
    /** 与待办的标题同一规则：问卷取第一题，其他确认取它自己的标题。 */
    title: NonEmptyStringSchema, question_count: PositiveIntegerSchema.nullable(),
    outcome: z.enum(['answered', 'skipped', 'approved', 'modified']),
    /** 只有一道题时给所选项的名称或填写的内容，多题为空。 */
    answers: z.array(NonEmptyStringSchema),
  }).strict(),
  z.object({
    kind: z.literal('decision'), id: NonEmptyStringSchema, at: timestamp,
    project_id: NonEmptyStringSchema, conversation_id: NonEmptyStringSchema,
    title: NonEmptyStringSchema,
    /** 几个方案都没选时为 null，要求写在 note 里。 */
    option_label: NonEmptyStringSchema.nullable(), note: NonEmptyStringSchema.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('task'), id: NonEmptyStringSchema, at: timestamp,
    project_id: NonEmptyStringSchema, document_node_id: NonEmptyStringSchema, record_id: NonEmptyStringSchema,
    title: z.string().nullable(),
    /** completed：退回给用户的任务由用户做完；reclaimed：放回待办。 */
    outcome: z.enum(['approved', 'returned', 'reclaimed', 'cancelled', 'completed']),
    note: NonEmptyStringSchema.nullable(),
  }).strict(),
]);
export type WorkbenchHandled = z.infer<typeof WorkbenchHandledSchema>;

/** 从新到旧翻页；`before` 不含自身，不给时从现在开始。 */
export const WorkbenchHandledQuerySchema = z.object({ before: queryMillis.optional() }).strict();
export type WorkbenchHandledQuery = z.infer<typeof WorkbenchHandledQuerySchema>;

export const WorkbenchHandledPageSchema = z.object({
  items: z.array(WorkbenchHandledSchema),
  /** 原样带回就能读下一页，没有更早的为 null。 */
  next_before: timestamp.nullable(),
  unavailable: z.array(WorkbenchSourceSchema),
}).strict();
export type WorkbenchHandledPage = z.infer<typeof WorkbenchHandledPageSchema>;

export const WorkbenchProjectSchema = z.object({
  project_id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  last_active_at: timestamp,
  status: WorkbenchProjectStatusSchema.nullable(),
  tasks: WorkbenchTasksSchema,
  progress: WorkbenchProgressSchema.nullable(),
  /** 最近几份，新的在前；数量有上限，总数看 `recent_output_count`。 */
  outputs: z.array(WorkbenchOutputSchema),
  /** `since` 之后有过改动的产出份数。 */
  recent_output_count: NonNegativeIntegerSchema,
  running: z.array(WorkbenchRunSchema),
  needs: z.array(WorkbenchNeedSchema),
  notices: z.array(WorkbenchNoticeSchema),
}).strict();
export type WorkbenchProject = z.infer<typeof WorkbenchProjectSchema>;

export const WorkbenchSummarySchema = z.object({
  generated_at: timestamp,
  /** “昨天以来”的起点：本机时区昨天零点。 */
  since: timestamp,
  projects: z.array(WorkbenchProjectSchema),
  /** 项目待办与未处理来件共用一个计数。来源不可用时不能展示为精确总数。 */
  attention_count: NonNegativeIntegerSchema,
  unavailable: z.array(WorkbenchSourceSchema),
}).strict();
export type WorkbenchSummary = z.infer<typeof WorkbenchSummarySchema>;

/** 一份等待回答的问卷全文，点开时才读。 */
export const WorkbenchQuestionDetailSchema = z.object({
  run_id: NonEmptyStringSchema,
  conversation_id: NonEmptyStringSchema,
  interaction_id: NonEmptyStringSchema,
  tool_call_id: NonEmptyStringSchema,
  questionnaire: QuestionnaireDataSchema,
}).strict();
export type WorkbenchQuestionDetail = z.infer<typeof WorkbenchQuestionDetailSchema>;

/** 回答或跳过。走原来那次运行的恢复链路；给 Agent 看的文字由 Host 按问卷生成，不接受界面传入。 */
export const WorkbenchQuestionAnswerSchema = z.object({
  interaction_id: NonEmptyStringSchema,
  /** 为 null 表示跳过。 */
  answers: QuestionnaireAnswersSchema.nullable(),
}).strict();
export type WorkbenchQuestionAnswer = z.infer<typeof WorkbenchQuestionAnswerSchema>;

/** 就地审核一条待审核任务，规则仍归任务所在的插件。 */
export const WorkbenchTaskReviewSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('approve'), project_id: NonEmptyStringSchema, document_node_id: NonEmptyStringSchema,
    record_id: NonEmptyStringSchema, revision: NonNegativeIntegerSchema, request_id: NonEmptyStringSchema,
  }).strict(),
  z.object({
    action: z.literal('return'), project_id: NonEmptyStringSchema, document_node_id: NonEmptyStringSchema,
    record_id: NonEmptyStringSchema, revision: NonNegativeIntegerSchema, request_id: NonEmptyStringSchema,
    note: TrimmedStringSchema,
  }).strict(),
]);
export type WorkbenchTaskReview = z.infer<typeof WorkbenchTaskReviewSchema>;
