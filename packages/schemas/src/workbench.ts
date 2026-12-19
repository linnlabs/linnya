import { z } from 'zod';

import { ConversationActivitySchema } from './conversation-activity';
import { PendingDecisionSchema } from './conversation-decisions';

/**
 * 跨项目工作台的只读汇总。
 *
 * 每项事实都归原来的 owner：运行归 run registry，审批归 Commands，提问归对话交互，
 * 决策归发起它的对话，任务归贡献它的插件。这里只合并、去重、计数和给出跳转目标，不缓存也不改写。
 * 某个来源读不到时写进 `unavailable`，不能拿 0 或空列表冒充“没有”。
 */

const timestamp = z.number().int().nonnegative();

export const WorkbenchSourceSchema = z.enum([
  'runs', 'questions', 'approvals', 'decisions', 'tasks', 'progress', 'schedules',
]);
export type WorkbenchSource = z.infer<typeof WorkbenchSourceSchema>;

/** 当前动作只给事实，怎么说成人话由 Renderer 的工具展示决定。 */
export const WorkbenchRunStepSchema = z.object({
  tool_name: z.string().min(1),
  /** Shell 等参数看不懂的工具由模型填写的一句说明；没填为 null。 */
  description: z.string().min(1).nullable(),
  /** 工具动作的对象，例如文档名或搜索词；不含命令原文和完整参数。 */
  target: z.string().min(1).nullable(),
  started_at: timestamp,
}).strict();
export type WorkbenchRunStep = z.infer<typeof WorkbenchRunStepSchema>;

export const WorkbenchRunSchema = z.object({
  run_id: z.string().min(1),
  conversation_id: z.string().min(1),
  conversation_title: z.string().nullable(),
  agent_id: z.string().min(1).nullable(),
  /** 同一对话里的同步子运行带父运行；独立对话（含被派的）为 null。 */
  parent_run_id: z.string().min(1).nullable(),
  trigger: z.enum(['user', 'external', 'delegated', 'scheduled']),
  delegated_by: z.object({
    conversation_id: z.string().min(1), conversation_title: z.string().nullable(),
  }).strict().nullable(),
  activity: ConversationActivitySchema,
  started_at: timestamp,
  step: WorkbenchRunStepSchema.nullable(),
}).strict();
export type WorkbenchRun = z.infer<typeof WorkbenchRunSchema>;

/** 要用户动手的一件事。一条就是一件，计数等于条数。 */
export const WorkbenchNeedSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('question'), id: z.string().min(1), since: timestamp,
    conversation_id: z.string().min(1), run_id: z.string().min(1),
    tool_name: z.string().min(1),
    /** 问卷给第一题和题数；其他确认给它自己的标题，题数为 null。 */
    title: z.string().min(1), question_count: z.number().int().positive().nullable(),
  }).strict(),
  z.object({
    kind: z.literal('approval'), id: z.string().min(1), since: timestamp,
    conversation_id: z.string().min(1), run_id: z.string().min(1),
    description: z.string().min(1).nullable(), reason: z.string().min(1).nullable(),
  }).strict(),
  z.object({ kind: z.literal('decision'), id: z.string().min(1), since: timestamp, card: PendingDecisionSchema }).strict(),
  z.object({
    kind: z.literal('task'), id: z.string().min(1), since: timestamp,
    title: z.string().nullable(),
    cause: z.enum(['review', 'returned', 'unclaimed']),
    /** 最近一次交付或退回写下的说明。 */
    note: z.string().min(1).nullable(),
    document_node_id: z.string().min(1), record_id: z.string().min(1),
  }).strict(),
]);
export type WorkbenchNeed = z.infer<typeof WorkbenchNeedSchema>;

/** 异常提示：告诉用户发生了什么，不计入“需要你”。 */
export const WorkbenchNoticeSchema = z.object({
  kind: z.enum(['run_failed', 'run_interrupted', 'schedule_paused']),
  id: z.string().min(1),
  at: timestamp,
  title: z.string().nullable(),
  reason: z.string().min(1).nullable(),
  conversation_id: z.string().min(1).nullable(),
  scheduled_task_id: z.string().min(1).nullable(),
}).strict();
export type WorkbenchNotice = z.infer<typeof WorkbenchNoticeSchema>;

export const WorkbenchTaskCountsSchema = z.object({
  triage: z.number().int().nonnegative(),
  todo: z.number().int().nonnegative(),
  doing: z.number().int().nonnegative(),
  review: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  /** 状态为空或选项没有类别。单列出来，各项相加才对得上总数。 */
  uncategorized: z.number().int().nonnegative(),
}).strict();
export type WorkbenchTaskCounts = z.infer<typeof WorkbenchTaskCountsSchema>;

/** `no_table` 与 `unavailable` 必须分开：前者是项目没设任务表，后者是插件停用或读取失败。 */
export const WorkbenchTasksSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), counts: WorkbenchTaskCountsSchema, table_count: z.number().int().positive() }).strict(),
  z.object({ state: z.literal('no_table') }).strict(),
  z.object({ state: z.literal('unavailable') }).strict(),
]);
export type WorkbenchTasks = z.infer<typeof WorkbenchTasksSchema>;

/** 项目叙述：选定文档最上面一段。含未确认修订时照样显示最新内容，并说明还有几处没确认。 */
export const WorkbenchProgressSchema = z.object({
  document_node_id: z.string().min(1),
  title: z.string().min(1),
  /** 这次没读到正文时为 null，空文档是空串；两者不能混为一谈，也不能当成没指定文档。 */
  excerpt_markdown: z.string().nullable(),
  updated_at: timestamp,
  /** 这次没数出来时为 null，不能当成 0。 */
  pending_revision_count: z.number().int().nonnegative().nullable(),
}).strict();
export type WorkbenchProgress = z.infer<typeof WorkbenchProgressSchema>;

export const WorkbenchOutputSchema = z.object({
  document_node_id: z.string().min(1),
  title: z.string().min(1),
  document_type: z.string().min(1),
  action: z.enum(['created', 'updated']),
  at: timestamp,
  conversation_id: z.string().min(1).nullable(),
}).strict();
export type WorkbenchOutput = z.infer<typeof WorkbenchOutputSchema>;

export const WorkbenchProjectSchema = z.object({
  project_id: z.string().min(1),
  name: z.string().min(1),
  last_active_at: timestamp,
  tasks: WorkbenchTasksSchema,
  progress: WorkbenchProgressSchema.nullable(),
  outputs: z.array(WorkbenchOutputSchema),
  running: z.array(WorkbenchRunSchema),
  needs: z.array(WorkbenchNeedSchema),
  notices: z.array(WorkbenchNoticeSchema),
}).strict();
export type WorkbenchProject = z.infer<typeof WorkbenchProjectSchema>;

export const WorkbenchSummarySchema = z.object({
  generated_at: timestamp,
  projects: z.array(WorkbenchProjectSchema),
  /** 等于各项目 `needs` 条数之和；侧栏角标与页面同用它。 */
  needs_user_count: z.number().int().nonnegative(),
  unavailable: z.array(WorkbenchSourceSchema),
}).strict();
export type WorkbenchSummary = z.infer<typeof WorkbenchSummarySchema>;
