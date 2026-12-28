import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';

/** 文档节点或正文版本已不存在（包括随项目删除）时的稳定错误码。 */
export const DOCUMENT_NOT_FOUND_ERROR_CODE = 'DOCUMENT_NOT_FOUND' as const;

/** 只控制 Agent 的 Markdown 正文写入。设置读写共用完整值，不提供逐文档覆盖。 */
export const MARKDOWN_REVISION_SETTINGS_GET_CHANNEL = 'markdown-revisions:settings-get';
export const MARKDOWN_REVISION_SETTINGS_SET_CHANNEL = 'markdown-revisions:settings-set';
export const MarkdownRevisionSettingsSchema = z.object({
  mode: z.enum(['review', 'auto_accept']),
}).strict();
export type MarkdownRevisionSettings = z.infer<typeof MarkdownRevisionSettingsSchema>;
export const DEFAULT_MARKDOWN_REVISION_MODE = 'review';

/** Pending ID 表达一次未决修改；revision 表达这次修改的内容版本。 */
export const MarkdownPendingRevisionSchema = z.object({
  id: NonEmptyStringSchema,
  revision: PositiveIntegerSchema,
  blockId: NonEmptyStringSchema,
  newMarkdown: z.string(),
  source: z.enum(['ai', 'user', 'tool']),
  operation: z.enum(['insert', 'update', 'delete']).nullable(),
  metaJson: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number().nullable(),
}).strict();
export type MarkdownPendingRevisionDTO = z.infer<typeof MarkdownPendingRevisionSchema>;

export const MarkdownRevisionSnapshotSchema = z.object({
  content: z.unknown(),
  pendingRevisions: z.array(MarkdownPendingRevisionSchema),
  versionNumber: PositiveIntegerSchema,
}).strict();
export type MarkdownRevisionSnapshot = z.infer<typeof MarkdownRevisionSnapshotSchema>;

const mergedBlockIds = z.array(NonEmptyStringSchema).min(1).optional();
export const MarkdownRevisionCommitSchema = z.object({
  documentId: NonEmptyStringSchema,
  expectedVersionNumber: PositiveIntegerSchema,
  expectedPending: z.array(z.object({ id: NonEmptyStringSchema, revision: PositiveIntegerSchema }).strict()),
  // 本地基线和修订决策同事务提交，不能先清 Pending 再等待自动保存。
  baseline: z.unknown(),
  decision: z.union([
    z.object({
      mode: z.literal('accept'),
      blockId: NonEmptyStringSchema.optional(),
      // 审阅期间用户改过的块：提议是按改之前的正文生成的，整块替换会丢掉用户输入。
      // 这些块由 Editor 按屏幕所见（提议改动 + 用户输入）合进 baseline，后端只清 Pending、不再按提议替换。
      mergedBlockIds,
    }).strict(),
    z.object({ mode: z.literal('reject'), blockId: NonEmptyStringSchema.optional() }).strict(),
    // 行内部分接受/拒绝后，基线和剩余提议都必须落库；null 表示该块已完全处理。
    z.object({ mode: z.literal('resolve'), blockId: NonEmptyStringSchema, remainingMarkdown: z.string().nullable() }).strict(),
  ]).optional(),
}).strict();
export type MarkdownRevisionCommit = z.infer<typeof MarkdownRevisionCommitSchema>;

const rootReplacement = z.object({
  rootIndex: NonNegativeIntegerSchema,
  before: z.record(z.string(), z.unknown()),
  after: z.record(z.string(), z.unknown()),
}).strict();

// 一份提交只对应一个版本，不能让同一位置被覆盖两次。回执按相同顺序返回。
export const MarkdownRootEditSchema = MarkdownRevisionCommitSchema.pick({
  documentId: true, expectedVersionNumber: true,
}).extend({
  edits: z.array(rootReplacement).min(1).refine(
    edits => edits.every(({ rootIndex }, i) => i === 0 || rootIndex > edits[i - 1].rootIndex),
    '根块位置必须严格递增',
  ),
}).strict();
export type MarkdownRootEdit = z.infer<typeof MarkdownRootEditSchema>;
export const MarkdownRootEditResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('stale') }).strict(),
  z.object({ status: z.literal('saved'), mutationId: NonEmptyStringSchema, versionNumber: PositiveIntegerSchema, roots: z.array(z.unknown()).min(1) }).strict(),
]);
export type MarkdownRootEditResult = z.infer<typeof MarkdownRootEditResultSchema>;
// 整篇决定可显式引用已读版本。严格互斥，不能同时携带正文、局部范围或合并块。
const storedDecision = MarkdownRevisionCommitSchema.pick({
  documentId: true, expectedVersionNumber: true, expectedPending: true,
}).extend({
  useStoredBaseline: z.literal(true),
  acceptJsonBytes: z.literal(true),
  decision: z.object({ mode: z.enum(['accept', 'reject']) }).strict(),
}).strict();
// 同次决定携带原位输入时仍校验整份待审。独立的 edits 请求只用于无待审的普通保存。
const editedDecision = storedDecision.extend({
  baselineEdits: MarkdownRootEditSchema.shape.edits,
  decision: z.union([
    z.object({ mode: z.literal('accept'), mergedBlockIds }).strict(),
    z.object({ mode: z.literal('reject') }).strict(),
  ]),
});
const submission = z.union([editedDecision, storedDecision, MarkdownRevisionCommitSchema]);
export type MarkdownRevisionSubmission = z.infer<typeof submission>;
export const MarkdownRevisionRequestSchema = z.union([MarkdownRootEditSchema, submission]);
export type MarkdownRevisionRequest = z.infer<typeof MarkdownRevisionRequestSchema>;
