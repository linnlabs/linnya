import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';
import { ReadModelRootAgentSchema } from './conversation/selected-agent';
import { ProjectOverviewActorSchema } from './project-overview';

/** 页码从 1 起，指这一版里的位置。 */
const DocumentVersionPageNumberSchema = PositiveIntegerSchema;

/**
 * 文档类型在提交这一版时记下的“改了什么”，相对提交当时的上一版。
 * 历史清理后列表里相邻两版可能不再是提交时的父子，说明仍按提交时那一版讲；早于这项记录的版本没有。
 * - `created`：新建，共几页；
 * - `pages`：改了、新增了、只换了位置的是哪几页（这一版里的页码），删了几页；至少一项非空；
 * - `document`：有改动，但不落在具体哪一页（例如只改了标题或整体主题）。
 */
export const DocumentVersionChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), pageCount: NonNegativeIntegerSchema }).strict(),
  z.object({
    kind: z.literal('pages'),
    changed: z.array(DocumentVersionPageNumberSchema),
    added: z.array(DocumentVersionPageNumberSchema),
    /** 内容没变、只换了位置的页；没有时省略。 */
    moved: z.array(DocumentVersionPageNumberSchema).optional(),
    removedCount: NonNegativeIntegerSchema,
  }).strict().refine(
    change => change.changed.length + change.added.length + (change.moved?.length ?? 0) + change.removedCount > 0,
    { message: '没有页面改动时用 document。' },
  ),
  z.object({ kind: z.literal('document') }).strict(),
]);

export type DocumentVersionChange = z.infer<typeof DocumentVersionChangeSchema>;

/** 文档类型只向 Host 提供身份、时间和改动概要，不暴露版本载荷。 */
export const DocumentVersionSummarySchema = z.object({
  versionId: NonEmptyStringSchema,
  order: PositiveIntegerSchema,
  createdAt: NonNegativeIntegerSchema,
  isCurrent: z.boolean(),
  /** 恢复当时的来源快照；来源被清理后仍可显示，不参与排序或保留计算。 */
  restoredFrom: z.object({
    versionId: NonEmptyStringSchema,
    createdAt: NonNegativeIntegerSchema,
  }).strict().optional(),
  change: DocumentVersionChangeSchema.optional(),
}).strict();

export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummarySchema>;

/**
 * 这一版是谁改的。由 Host 按行动账本里登记到这一版的记录给出，文档类型不能提供。
 * 执行者种类、`agentId`、`rootAgent` 与项目概览同一约定（见 `toReadModelAgentId`、`toReadModelRootAgent`）；
 * 插件身份只在改动发生在文档当前项目时给出。`conversationTitle` 只给 Agent 运行（run、subrun）：
 * 经命令行的改动所在的是工具会话，不是用户的对话；对话已删除或不属于本项目时为 null。
 */
export const DocumentVersionAuthorSchema = z.object({
  actor: ProjectOverviewActorSchema,
  pluginId: NonEmptyStringSchema.nullable(),
  agentId: NonEmptyStringSchema.nullable(),
  rootAgent: ReadModelRootAgentSchema.nullable(),
  externalExecutor: NonEmptyStringSchema.nullable(),
  conversationTitle: z.string().nullable(),
}).strict();

export type DocumentVersionAuthor = z.infer<typeof DocumentVersionAuthorSchema>;

/** 历史列表的一行：文档类型给的版本概要，加上 Host 查到的执行者；账本没有这一版的记录时省略。 */
export const DocumentHistoryEntrySchema = DocumentVersionSummarySchema.extend({
  author: DocumentVersionAuthorSchema.optional(),
}).strict();

export type DocumentHistoryEntry = z.infer<typeof DocumentHistoryEntrySchema>;

/** 同一次查询的快照，避免列表和 current 分两次读取产生竞争。 */
export const DocumentVersionListSchema = z.array(DocumentVersionSummarySchema).superRefine((rows, ctx) => {
  const ids = new Set<string>();
  let previousOrder = Infinity;
  for (const [index, row] of rows.entries()) {
    if (ids.has(row.versionId) || row.order >= previousOrder) {
      ctx.addIssue({ code: 'custom', path: [index], message: '版本身份必须唯一，order 必须严格降序。' });
    }
    ids.add(row.versionId);
    previousOrder = row.order;
  }
  if (rows.length > 0 && (!rows[0].isCurrent || rows.filter(row => row.isCurrent).length !== 1)) {
    ctx.addIssue({ code: 'custom', message: '非空历史必须且只能以当前版本开头。' });
  }
});

export const DocumentVersionRestoreRequestSchema = z.object({
  documentId: NonEmptyStringSchema,
  versionId: NonEmptyStringSchema,
  expectedCurrentVersionId: NonEmptyStringSchema,
  /** 发起恢复的编辑会话；内容owner据此把恢复记入该会话的用户撤销栈。 */
  clientSessionId: NonEmptyStringSchema.optional(),
}).strict();

export type DocumentVersionRestoreRequest = z.infer<typeof DocumentVersionRestoreRequestSchema>;

export const DocumentHistoryFailureCodeSchema = z.enum([
  'document_not_found',
  'history_unavailable',
  'version_not_found',
  'version_conflict',
  'version_corrupt',
  'preview_failed',
  'restore_failed',
]);

export type DocumentHistoryFailureCode = z.infer<typeof DocumentHistoryFailureCodeSchema>;

export const DocumentHistoryListRequestSchema = z.object({ documentId: NonEmptyStringSchema }).strict();
const failure = z.object({ success: z.literal(false), code: DocumentHistoryFailureCodeSchema }).strict();
export const DocumentHistoryListResponseSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), recent: z.array(DocumentHistoryEntrySchema), earlier: z.array(DocumentHistoryEntrySchema) }).strict(),
  failure,
]);
export const DocumentHistoryRestoreResponseSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), current: DocumentVersionSummarySchema }).strict(),
  failure,
]);
export type DocumentHistoryListResponse = z.infer<typeof DocumentHistoryListResponseSchema>;
export type DocumentHistoryRestoreResponse = z.infer<typeof DocumentHistoryRestoreResponseSchema>;
