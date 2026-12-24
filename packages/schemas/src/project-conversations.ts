import { z } from 'zod';
import {
  NonEmptyStringSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  TrimmedStringSchema,
} from './scalar-schemas';
import { ConversationActivitySchema } from './conversation-activity';
import { ConversationOriginSchema } from './conversation/history';

/**
 * 项目概览的对话页：列出项目里的对话、每个对话改过的文档与占用的存储。
 * 对话不进项目树；这里只读对话持久化、行动账本与对话工作目录。
 * 走本地 HTTP（与存储空间相同），因为占用测量要读对话工作目录；清理过程文件复用存储空间的接口。
 */
export const PROJECT_CONVERSATIONS_API_BASE = '/api/v1/project-conversations' as const;

/** 一次搜索最多返回的对话数；超出时 `truncated` 为 true。 */
export const PROJECT_CONVERSATIONS_SEARCH_LIMIT = 200;
/** 详情里“第一个问题”“最后的答复”的最大字符数，超出截断。 */
export const PROJECT_CONVERSATIONS_EXCERPT_MAX_CHARS = 600;

const Id = TrimmedStringSchema;

export const ProjectConversationsRequestSchema = z.object({ project_id: Id }).strict();
export const ProjectConversationDetailRequestSchema = z.object({ project_id: Id, conversation_id: Id }).strict();
export const ProjectConversationsSearchRequestSchema = z.object({
  project_id: Id,
  query: TrimmedStringSchema.max(200),
}).strict();
export const ProjectConversationsMeasureRequestSchema = z.object({
  project_id: Id,
  /** 只测这些对话；省略时测本项目里测量结果过期或没有测过的对话。 */
  conversation_ids: z.array(Id).min(1).max(500).optional(),
}).strict();

/**
 * 一个对话占用的存储。对话记录是数据库里这个对话的全部记录（含执行过程），
 * 附件是它引用的资产（被多个对话共用时每个对话都计入），过程文件是对话工作目录。
 */
export const ProjectConversationStorageSchema = z.object({
  record_bytes: NonNegativeIntegerSchema,
  attachment_bytes: NonNegativeIntegerSchema,
  /** 共用附件：同一资产也被别的对话引用。 */
  has_shared_attachments: z.boolean(),
  /** 工作目录不可读时为 null，不伪装成 0。 */
  work_file_bytes: NonNegativeIntegerSchema.nullable(),
  work_files_state: z.enum(['not_created', 'previous_files_unavailable', 'available', 'unavailable']),
  measured_at: NonNegativeIntegerSchema,
}).strict();

/** 读取合同里的 Agent：注册表 ID，默认 Agent 为 null（见 `toReadModelAgentId`）。显示名由 Renderer 从注册表取。 */
const ReadModelAgentId = NonEmptyStringSchema.nullable();

export const ProjectConversationRowSchema = z.object({
  conversation_id: Id,
  title: z.string(),
  /**
   * 这个对话里实际回复过的 Agent：根运行按 Agent 去重，最近回复的在前。
   * 内部 Agent 和历史标题运行不算；还没有回复时为空数组。
   */
  replied_agent_ids: z.array(ReadModelAgentId),
  /** 对话当前选用的 Agent，下一次回复由它执行。 */
  selected_agent_id: ReadModelAgentId,
  /** 发起入口；只有 Linnya CLI 工具调用创建的对话带此字段，没有即普通对话。取值与对话历史合同的 `origin` 相同。 */
  origin: ConversationOriginSchema.optional(),
  /** 用户发了几条消息。 */
  turn_count: NonNegativeIntegerSchema,
  /** 账本里这个对话在本项目改过的文档数（去重）。 */
  changed_document_count: NonNegativeIntegerSchema,
  created_at: NonNegativeIntegerSchema,
  last_event_at: NonNegativeIntegerSchema,
  is_pinned: z.boolean(),
  /** 最近一次测量的结果；没有测过，或测量后对话又有新活动时为 null，需要重新测量。 */
  storage: ProjectConversationStorageSchema.nullable(),
}).strict();

/**
 * 对话里出过力的执行者，既是对话列表“Agent”列的显示项，也是 Agent 筛选和 CLI `--agent` 的取值：
 * 发起入口在前，其后是实际回复过的 Agent（默认 Agent 为 null）。
 * 入口的取值（目前只有 `linnya_cli`）与 Agent 注册表 ID 共用这一个命名空间，注册表 ID 不得取入口的值。
 */
export function projectConversationActorIds(
  row: Pick<ProjectConversationRow, 'origin' | 'replied_agent_ids'>,
): (string | null)[] {
  return [...(row.origin ? [row.origin] : []), ...row.replied_agent_ids];
}

export const ProjectConversationsSchema = z.object({
  project_id: Id,
  conversations: z.array(ProjectConversationRowSchema),
}).strict();

export const ProjectConversationQueryOptionsSchema = z.object({
  query: z.string().trim().max(200).default(''),
  agent: Id.nullable().default(null),
  activity: z.enum(['any', 'today', 'week', 'month']).default('any'),
  documents: z.enum(['any', 'changed', 'unchanged']).default('any'),
  sort: z.enum(['title', 'turns', 'documents', 'activity', 'storage']).default('activity'),
  direction: z.enum(['asc', 'desc']).default('desc'),
}).strict();

export const ProjectConversationsQueryRequestSchema = z.object({
  project_id: Id,
  ...ProjectConversationQueryOptionsSchema.shape,
}).strict();

export const ProjectConversationsQuerySchema = z.object({
  project_id: Id,
  conversations: z.array(ProjectConversationRowSchema),
  excerpts: z.record(z.string(), z.string().nullable()),
  activities: z.record(z.string(), ConversationActivitySchema),
  truncated: z.boolean(),
}).strict();

export type ProjectConversationQueryOptions = z.infer<typeof ProjectConversationQueryOptionsSchema>;
export type ProjectConversationsQueryRequest = z.infer<typeof ProjectConversationsQueryRequestSchema>;
export type ProjectConversationsQuery = z.infer<typeof ProjectConversationsQuerySchema>;

export const ProjectConversationChangedDocumentSchema = z.object({
  document_id: Id,
  node_type: NonEmptyStringSchema,
  title: z.string(),
  parent_id: NonEmptyStringSchema.nullable(),
  /** 文档已删除（含在回收站）时为 true，界面不可打开。 */
  deleted: z.boolean(),
  last_changed_at: NonNegativeIntegerSchema,
  /** 只对内建 Markdown 给出当前待审阅修订数；其他类型为 null。 */
  pending_revision_count: NonNegativeIntegerSchema.nullable(),
}).strict();

/** 对话里派出的一种子 Agent 与它的子运行次数。 */
export const ProjectConversationSubagentSchema = z.object({
  agent_id: ReadModelAgentId,
  run_count: PositiveIntegerSchema,
}).strict();

export const ProjectConversationDetailSchema = z.object({
  conversation_id: Id,
  /** 子运行按 Agent 计数，次数多的在前；内部 Agent 不算。 */
  subagents: z.array(ProjectConversationSubagentSchema),
  first_question: z.string().nullable(),
  last_answer: z.string().nullable(),
  changed_documents: z.array(ProjectConversationChangedDocumentSchema),
  storage: ProjectConversationStorageSchema.nullable(),
}).strict();

export const ProjectConversationSearchMatchSchema = z.object({
  conversation_id: Id,
  /** 标题命中时为 null；内容命中时为命中处前后的一小段原文。 */
  excerpt: z.string().nullable(),
}).strict();

export const ProjectConversationsSearchSchema = z.object({
  matches: z.array(ProjectConversationSearchMatchSchema),
  truncated: z.boolean(),
}).strict();

export const ProjectConversationsMeasureSchema = z.object({
  measurements: z.array(z.object({
    conversation_id: Id,
    storage: ProjectConversationStorageSchema,
  }).strict()),
}).strict();

export type ProjectConversationsRequest = z.infer<typeof ProjectConversationsRequestSchema>;
export type ProjectConversationDetailRequest = z.infer<typeof ProjectConversationDetailRequestSchema>;
export type ProjectConversationsSearchRequest = z.infer<typeof ProjectConversationsSearchRequestSchema>;
export type ProjectConversationsMeasureRequest = z.infer<typeof ProjectConversationsMeasureRequestSchema>;
export type ProjectConversationStorage = z.infer<typeof ProjectConversationStorageSchema>;
export type ProjectConversationRow = z.infer<typeof ProjectConversationRowSchema>;
export type ProjectConversations = z.infer<typeof ProjectConversationsSchema>;
export type ProjectConversationChangedDocument = z.infer<typeof ProjectConversationChangedDocumentSchema>;
export type ProjectConversationSubagent = z.infer<typeof ProjectConversationSubagentSchema>;
export type ProjectConversationDetail = z.infer<typeof ProjectConversationDetailSchema>;
export type ProjectConversationSearchMatch = z.infer<typeof ProjectConversationSearchMatchSchema>;
export type ProjectConversationsSearch = z.infer<typeof ProjectConversationsSearchSchema>;
export type ProjectConversationsMeasure = z.infer<typeof ProjectConversationsMeasureSchema>;
