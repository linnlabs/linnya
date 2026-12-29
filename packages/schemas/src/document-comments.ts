import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { DocumentCommentQuoteSchema } from './document-comment-quote';
import { UserFacingMessageSchema } from './user-facing-message';

/**
 * 评论：写在文档某一处的讨论。一条讨论 = 一处内容 + 第一条评论 + 若干回复，只有“未解决”和“已解决”两种状态。
 *
 * 所有文档类型共用这份合同。存在哪里、谁能做什么见 `src/domains/comments/README.md`。
 */

/** Agent 的最终回答原样作为回复写回，上限要容得下一份完整说明。 */
export const DOCUMENT_COMMENT_BODY_MAX_LENGTH = 20_000;

/** 一次最多标记这么多条讨论。 */
export const DOCUMENT_COMMENT_BATCH_LIMIT = 500;

const DocumentIdSchema = TrimmedStringSchema;
const CommentIdSchema = TrimmedStringSchema.max(128);
const CommentTimeSchema = NonNegativeIntegerSchema;

/** 文档里可以挂评论的一部分：段落、格子、元素、卡片等。编号由文档类型定义，其他代码不解析它。 */
export const DocumentCommentPartSchema = NonEmptyStringSchema.max(512);

/** 正文是 Markdown 文字，可以有链接和 @，不放图片。 */
export const DocumentCommentBodySchema = TrimmedStringSchema.max(DOCUMENT_COMMENT_BODY_MAX_LENGTH);

/** 固定文案（例如“第 3 页”）用本地化消息，用户自己的内容（例如记录标题）直接给文字。 */
export const DocumentCommentLabelSchema = z.union([NonEmptyStringSchema, UserFacingMessageSchema]);

/**
 * 谁写的。`name` 是写评论时的名字：角色后来改名或删除，旧评论仍说得出是谁写的。
 * - `agent`：Linnya 的 Agent。`agentId` 按 `toReadModelAgentId` 的约定，默认 Agent 为 null；子任务写的记在发起它的 Agent 名下。
 * - `external`：经命令行写入的外部调用方，名字由对方自报，只用于显示，没报为 null。
 * `conversationId` 用来从评论打开那次对话；对话已删除时打不开，评论本身不受影响。
 */
export const DocumentCommentAuthorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }).strict(),
  z.object({
    kind: z.literal('agent'),
    agentId: NonEmptyStringSchema.nullable(),
    name: NonEmptyStringSchema,
    conversationId: NonEmptyStringSchema.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('external'),
    name: NonEmptyStringSchema.nullable(),
    conversationId: NonEmptyStringSchema.nullable(),
  }).strict(),
]);

/** 评论说的是哪里。`label` 与 `excerpt` 是写评论时留下的，内容删掉以后仍说得清当时评论的是什么。 */
export const DocumentCommentTargetSchema = z.object({
  part: DocumentCommentPartSchema,
  /** 只评论其中几个字时才有；为 null 就是评论整个部分。 */
  quote: DocumentCommentQuoteSchema.nullable(),
  label: DocumentCommentLabelSchema,
  /** 选中的文字或这一部分开头的文字；图片、连线等没有文字的为 null。 */
  excerpt: NonEmptyStringSchema.nullable(),
}).strict();

/**
 * 评论的内容现在怎么样，读取时算出，不保存：
 * - `current`：还在，文字对得上；
 * - `changed`：还在，但当时的文字已经改动，评论退回到所在的部分；
 * - `deleted`：这一部分已经没有了，评论只留在列表里。内容恢复后自动接回。
 */
export const DocumentCommentAnchorSchema = z.enum(['current', 'changed', 'deleted']);

export const DocumentCommentReplySchema = z.object({
  id: CommentIdSchema,
  author: DocumentCommentAuthorSchema,
  body: DocumentCommentBodySchema,
  createdAt: CommentTimeSchema,
}).strict();

/** 一条讨论。它的 `id` 就是第一条评论的编号。 */
export const DocumentCommentThreadSchema = DocumentCommentReplySchema.extend({
  target: DocumentCommentTargetSchema,
  anchor: DocumentCommentAnchorSchema,
  resolvedAt: CommentTimeSchema.nullable(),
  replies: z.array(DocumentCommentReplySchema),
}).strict();

export type DocumentCommentLabel = z.infer<typeof DocumentCommentLabelSchema>;
export type DocumentCommentAuthor = z.infer<typeof DocumentCommentAuthorSchema>;
export type DocumentCommentTarget = z.infer<typeof DocumentCommentTargetSchema>;
export type DocumentCommentAnchor = z.infer<typeof DocumentCommentAnchorSchema>;
export type DocumentCommentReply = z.infer<typeof DocumentCommentReplySchema>;
export type DocumentCommentThread = z.infer<typeof DocumentCommentThreadSchema>;

/** 一条讨论在内容里的位置：第几部分、部分里从哪个字开始。 */
export interface PlacedCommentThread {
  readonly thread: DocumentCommentThread;
  readonly order: number;
  readonly start: number;
}

/** 按内容先后排列；同一处的按写的先后，内容已删除的在最后。列表、内容旁的卡片和命令行共用这一个顺序。 */
export function sortPlacedCommentThreads(placed: readonly PlacedCommentThread[]): DocumentCommentThread[] {
  const deletedLast = (value: PlacedCommentThread) => value.thread.anchor === 'deleted' ? 1 : 0;
  return [...placed].sort((left, right) => deletedLast(left) - deletedLast(right)
    || left.order - right.order
    || left.start - right.start
    || left.thread.createdAt - right.thread.createdAt).map(value => value.thread);
}

/**
 * 对评论的一次操作。`commentId` 可以是第一条评论，也可以是回复；新评论的编号由发起方生成，界面不用等回应就能显示。
 * 删除第一条评论等于删除整条讨论。
 */
export const DocumentCommentCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create'),
    commentId: CommentIdSchema,
    part: DocumentCommentPartSchema,
    quote: DocumentCommentQuoteSchema.nullable(),
    body: DocumentCommentBodySchema,
  }).strict(),
  z.object({
    type: z.literal('reply'),
    threadId: CommentIdSchema,
    commentId: CommentIdSchema,
    body: DocumentCommentBodySchema,
  }).strict(),
  z.object({ type: z.literal('edit'), commentId: CommentIdSchema, body: DocumentCommentBodySchema }).strict(),
  z.object({ type: z.literal('delete'), commentId: CommentIdSchema }).strict(),
  /** 撤回刚才的删除。 */
  z.object({ type: z.literal('restore'), commentId: CommentIdSchema }).strict(),
  z.object({
    type: z.literal('set_resolved'),
    threadIds: z.array(CommentIdSchema).min(1).max(DOCUMENT_COMMENT_BATCH_LIMIT),
    resolved: z.boolean(),
  }).strict(),
]);

export type DocumentCommentCommand = z.infer<typeof DocumentCommentCommandSchema>;

export const DocumentCommentFailureCodeSchema = z.enum([
  'document_not_found',
  /** 这种文档类型不支持评论，或它的插件已停用。 */
  'comments_unavailable',
  'comment_not_found',
  'comment_exists',
  /** 要评论的部分已经不在了。 */
  'part_not_found',
  /** 选中的文字已经不在这一部分里。 */
  'quote_not_found',
  /** 权限规则不允许，例如 Agent 删除用户写的评论。 */
  'not_allowed',
  'comment_failed',
]);

export type DocumentCommentFailureCode = z.infer<typeof DocumentCommentFailureCodeSchema>;

export const DocumentCommentListRequestSchema = z.object({
  documentId: DocumentIdSchema,
  /** 编辑器初次安装时已有正文中的讨论，只缺内容被删后留下的讨论。 */
  anchor: z.literal('deleted').optional(),
}).strict();
export const DocumentCommentApplyRequestSchema = z.object({
  documentId: DocumentIdSchema,
  command: DocumentCommentCommandSchema,
}).strict();

/**
 * 列表默认返回全部讨论，按内容先后排列，内容已删除的排在最后；操作返回受影响的讨论的最新样子，已删除的不返回。
 */
export const DocumentCommentThreadsResponseSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), threads: z.array(DocumentCommentThreadSchema) }).strict(),
  z.object({ success: z.literal(false), code: DocumentCommentFailureCodeSchema }).strict(),
]);

export type DocumentCommentListRequest = z.infer<typeof DocumentCommentListRequestSchema>;
export type DocumentCommentApplyRequest = z.infer<typeof DocumentCommentApplyRequestSchema>;
export type DocumentCommentThreadsResponse = z.infer<typeof DocumentCommentThreadsResponseSchema>;
