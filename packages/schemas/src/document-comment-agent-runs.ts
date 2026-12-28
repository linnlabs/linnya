import { z } from 'zod';
import { NonEmptyStringSchema, TrimmedStringSchema } from './scalar-schemas';
import { ConversationSelectedAgentIdSchema } from './conversation/selected-agent';
import { DocumentCommentFailureCodeSchema } from './document-comments';
import { ReasoningEffortSchema } from './model-picker';

/**
 * 把评论交给 Agent 处理的界面合同。
 *
 * 评论本身见 `document-comments.ts`；谁在处理、处理到哪由
 * `src/app-hosts/linnya/application/comment-agent-runs/README.md` 说明。状态变化沿用 `workspace.comments.updated`。
 */

/** 一次最多交这么多条：Agent 要逐条回复，再多一次运行也处理不完。 */
export const DOCUMENT_COMMENT_AGENT_RUN_THREAD_LIMIT = 50;

/** 多条时给 Agent 的一句说明，只是一条普通消息的长度。 */
export const DOCUMENT_COMMENT_AGENT_RUN_MESSAGE_MAX_LENGTH = 2_000;

const DocumentIdSchema = TrimmedStringSchema;
const ThreadIdsSchema = z.array(TrimmedStringSchema.max(128)).min(1).max(DOCUMENT_COMMENT_AGENT_RUN_THREAD_LIMIT)
  .refine(ids => new Set(ids).size === ids.length, { message: '讨论编号不能重复' });

/** 失败的原因；具体错误在对话里看。 */
export const DocumentCommentAgentRunFailureReasonSchema = z.enum([
  'run_failed',
  /** 应用退出时还没运行完。 */
  'app_quit',
]);

/**
 * 一条讨论正由哪个 Agent 处理、处理得怎么样。回复已经写回的不返回。
 * - `needs_user`：等用户批准命令或回答提问，到对话里处理；
 * - `failed` / `stopped` / `no_reply`：都能对同一个 Agent 再交一次；
 * - `no_reply`：运行完成了，但这条讨论没有收到回复。
 */
export const DocumentCommentAgentRunSchema = z.discriminatedUnion('status', [
  z.object({
    threadId: NonEmptyStringSchema,
    agentId: ConversationSelectedAgentIdSchema,
    conversationId: NonEmptyStringSchema,
    status: z.enum(['running', 'needs_user', 'stopped', 'no_reply']),
  }).strict(),
  z.object({
    threadId: NonEmptyStringSchema,
    agentId: ConversationSelectedAgentIdSchema,
    conversationId: NonEmptyStringSchema,
    status: z.literal('failed'),
    reason: DocumentCommentAgentRunFailureReasonSchema,
  }).strict(),
]);

export const DocumentCommentAgentRunsListRequestSchema = z.object({ documentId: DocumentIdSchema }).strict();

export const DocumentCommentAgentRunsStartRequestSchema = z.object({
  documentId: DocumentIdSchema,
  threadIds: ThreadIdsSchema,
  agentId: ConversationSelectedAgentIdSchema,
  modelId: TrimmedStringSchema,
  /** null 表示按模型默认的思考强度。 */
  reasoningEffort: ReasoningEffortSchema.nullable(),
  /** 只有一条时 Agent 收到的就是评论原话，不带说明；多条时必须给一句。 */
  message: TrimmedStringSchema.max(DOCUMENT_COMMENT_AGENT_RUN_MESSAGE_MAX_LENGTH).nullable(),
}).strict().refine(request => (request.threadIds.length > 1) === (request.message !== null), {
  message: '一次交多条时必须带说明，只交一条时不带',
  path: ['message'],
});

export const DocumentCommentAgentRunsStopRequestSchema = z.object({
  documentId: DocumentIdSchema,
  threadIds: ThreadIdsSchema,
}).strict();

export const DocumentCommentAgentRunsFailureCodeSchema = z.enum([
  ...DocumentCommentFailureCodeSchema.extract([
    'document_not_found', 'comments_unavailable', 'comment_not_found', 'comment_failed',
  ]).options,
  /** 没有这个 Agent，或它已停用、不能新建对话。 */
  'agent_unavailable',
  'model_unavailable',
  /** 其中有讨论正在处理。 */
  'already_running',
  /** 对话没能开始运行。 */
  'start_failed',
]);

/** 成功时总是返回整份文档的最新状态，界面直接替换，不用自己合并。 */
export const DocumentCommentAgentRunsResponseSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), runs: z.array(DocumentCommentAgentRunSchema) }).strict(),
  z.object({ success: z.literal(false), code: DocumentCommentAgentRunsFailureCodeSchema }).strict(),
]);

export type DocumentCommentAgentRunFailureReason = z.infer<typeof DocumentCommentAgentRunFailureReasonSchema>;
export type DocumentCommentAgentRun = z.infer<typeof DocumentCommentAgentRunSchema>;
export type DocumentCommentAgentRunsListRequest = z.input<typeof DocumentCommentAgentRunsListRequestSchema>;
export type DocumentCommentAgentRunsStartRequest = z.input<typeof DocumentCommentAgentRunsStartRequestSchema>;
export type DocumentCommentAgentRunsStopRequest = z.input<typeof DocumentCommentAgentRunsStopRequestSchema>;
export type DocumentCommentAgentRunsFailureCode = z.infer<typeof DocumentCommentAgentRunsFailureCodeSchema>;
export type DocumentCommentAgentRunsResponse = z.infer<typeof DocumentCommentAgentRunsResponseSchema>;
