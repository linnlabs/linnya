import { z } from 'zod';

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
  id: z.string().min(1),
  revision: z.number().int().positive(),
  blockId: z.string().min(1),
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
  versionNumber: z.number().int().positive(),
}).strict();
export type MarkdownRevisionSnapshot = z.infer<typeof MarkdownRevisionSnapshotSchema>;

export const MarkdownRevisionCommitSchema = z.object({
  documentId: z.string().min(1),
  expectedVersionNumber: z.number().int().positive(),
  expectedPending: z.array(z.object({ id: z.string().min(1), revision: z.number().int().positive() }).strict()),
  // 本地基线和修订决策同事务提交，不能先清 Pending 再等待自动保存。
  baseline: z.unknown(),
  decision: z.union([
    z.object({
      mode: z.literal('accept'),
      blockId: z.string().min(1).optional(),
      // 审阅期间用户改过的块：提议是按改之前的正文生成的，整块替换会丢掉用户输入。
      // 这些块由 Editor 按屏幕所见（提议改动 + 用户输入）合进 baseline，后端只清 Pending、不再按提议替换。
      mergedBlockIds: z.array(z.string().min(1)).min(1).optional(),
    }).strict(),
    z.object({ mode: z.literal('reject'), blockId: z.string().min(1).optional() }).strict(),
    // 行内部分接受/拒绝后，基线和剩余提议都必须落库；null 表示该块已完全处理。
    z.object({ mode: z.literal('resolve'), blockId: z.string().min(1), remainingMarkdown: z.string().nullable() }).strict(),
  ]).optional(),
}).strict();
export type MarkdownRevisionCommit = z.infer<typeof MarkdownRevisionCommitSchema>;

// 单块编辑是普通正文保存的窄请求，不携带修订决定。旧块与版本同时构成写入条件。
export const MarkdownRootEditSchema = MarkdownRevisionCommitSchema.pick({
  documentId: true, expectedVersionNumber: true,
}).extend({
  rootIndex: z.number().int().nonnegative(),
  before: z.record(z.string(), z.unknown()),
  after: z.record(z.string(), z.unknown()),
}).strict();
export type MarkdownRootEdit = z.infer<typeof MarkdownRootEditSchema>;
export const MarkdownRootEditResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('stale') }).strict(),
  z.object({ status: z.literal('saved'), mutationId: z.string().min(1), versionNumber: z.number().int().positive(), root: z.unknown() }).strict(),
]);
export type MarkdownRootEditResult = z.infer<typeof MarkdownRootEditResultSchema>;
export const MarkdownRevisionRequestSchema = z.union([MarkdownRootEditSchema, MarkdownRevisionCommitSchema]);
export type MarkdownRevisionRequest = z.infer<typeof MarkdownRevisionRequestSchema>;
