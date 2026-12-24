import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';

export const DocumentReferenceInputSchema = z.object({
  referenceId: NonEmptyStringSchema.max(256),
  targetDocumentId: NonEmptyStringSchema,
  kind: NonEmptyStringSchema.max(80),
}).strict();
export type DocumentReferenceInput = z.infer<typeof DocumentReferenceInputSchema>;
export const ReplaceDocumentReferencesInputSchema = z.object({
  sourceDocumentId: NonEmptyStringSchema,
  references: z.array(DocumentReferenceInputSchema),
}).strict();
export type ReplaceDocumentReferencesInput = z.infer<typeof ReplaceDocumentReferencesInputSchema>;
export const DocumentReferenceResolutionSchema = z.object({
  targetDocumentId: z.string(),
  status: z.enum(['available', 'deleted', 'outside_project']),
  title: z.string().nullable(),
  nodeType: z.string().nullable(),
}).strict();
export type DocumentReferenceResolution = z.infer<typeof DocumentReferenceResolutionSchema>;
export const DocumentBacklinkSchema = DocumentReferenceInputSchema.extend({
  sourceDocumentId: z.string(),
  sourceTitle: z.string(),
  sourceNodeType: z.string(),
});
export type DocumentBacklink = z.infer<typeof DocumentBacklinkSchema>;

/**
 * blockId 为空时引用整篇；指向目标文档的一个根块时，标题块引用这一节（到下一个同级或更高标题之前），
 * 其他块只引用这一块。范围在读取时按目标的当前结构算出，不存进引用里。
 */
export const InlineDocumentReferenceAttrsSchema = z.object({ documentId: NonEmptyStringSchema, referenceId: NonEmptyStringSchema, blockId: NonEmptyStringSchema.nullable().optional() }).strict();
export const DocumentReferenceCandidateSchema = z.object({ documentId: z.string(), title: z.string(), nodeType: z.string(), path: z.string(), projectId: z.string() }).strict();
export const DocumentReferenceSearchRequestSchema = z.object({ projectId: NonEmptyStringSchema, keyword: z.string().max(256), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const DocumentReferenceCandidatesSchema = z.array(DocumentReferenceCandidateSchema);
export const DocumentReferencePresentationRequestSchema = z.object({ projectId: NonEmptyStringSchema, documentId: NonEmptyStringSchema }).strict();
export const DocumentReferencePresentationSchema = z.object({
  documentId: z.string(), status: z.enum(['available', 'deleted', 'outside_project', 'plugin_unavailable']), title: z.string().nullable(), nodeType: z.string().nullable(), path: z.string().nullable(),
}).strict();
export type DocumentReferenceCandidate = z.infer<typeof DocumentReferenceCandidateSchema>;
export type DocumentReferencePresentation = z.infer<typeof DocumentReferencePresentationSchema>;

/** 可信读取/准备生成，提交时再次核对命名空间；模型不能自行批准或提供身份 hash。 */
export const DocumentReferenceMarkdownBindingSchema = z.object({
  referenceId: NonEmptyStringSchema, targetDocumentId: NonEmptyStringSchema, path: z.string().startsWith('workspace:/'), label: z.string(),
  // 段落/小节引用的目标块：Agent 读到的仍是整篇链接，改写后按已读基线把这一身份原样还回去。
  blockId: NonEmptyStringSchema.optional(),
}).strict();
export type DocumentReferenceMarkdownBinding = z.infer<typeof DocumentReferenceMarkdownBindingSchema>;

/** 只来自调用方正式历史/撤回记录的稳定出现位置身份，不是模型批准参数。 */
export const DocumentReferenceRetainedIdentitySchema = z.object({ referenceId: NonEmptyStringSchema.max(256), targetDocumentId: NonEmptyStringSchema }).strict();
export type DocumentReferenceRetainedIdentity = z.infer<typeof DocumentReferenceRetainedIdentitySchema>;

export const DocumentReferenceDeletionRequestSchema = z.object({ nodeIds: z.array(NonEmptyStringSchema).min(1) }).strict();
export const DocumentReferenceDeletionPreviewSchema = z.object({ referenceCount: NonNegativeIntegerSchema, referencingDocumentCount: NonNegativeIntegerSchema, documents: z.array(z.object({ sourceDocumentId: z.string(), title: z.string(), nodeType: z.string(), referenceCount: PositiveIntegerSchema }).strict()) }).strict();
export type DocumentReferenceDeletionPreview = z.infer<typeof DocumentReferenceDeletionPreviewSchema>;

/** 反向列表按来源文档分组分页，同一文档内的多种引用统一计数。 */
export const DocumentBacklinkSourceSchema = z.object({ sourceDocumentId: z.string(), title: z.string(), nodeType: z.string(), referenceCount: PositiveIntegerSchema }).strict();
export const DocumentBacklinksRequestSchema = DocumentReferencePresentationRequestSchema.extend({ offset: NonNegativeIntegerSchema.default(0), limit: z.number().int().min(1).max(100).default(50) }).strict();
export const DocumentBacklinksPageSchema = z.object({ referenceCount: NonNegativeIntegerSchema, documentCount: NonNegativeIntegerSchema, documents: z.array(DocumentBacklinkSourceSchema), nextOffset: NonNegativeIntegerSchema.nullable() }).strict();
/**
 * “被引用”弹窗按每一处列出。Host 内部合同，不进插件门面：插件用上面按来源文档聚合的分页列表。
 * 正文片段只给与目标同项目的活动来源；来源删除或移出项目后整条不再出现，不留片段。
 */
export const DocumentOccurrenceContextSchema = z.object({ before: z.string(), hit: z.string(), after: z.string() }).strict();
export const DocumentBacklinkOccurrenceSchema = z.object({
  sourceDocumentId: z.string(), sourceTitle: z.string(), sourceNodeType: z.string(),
  // confirmed：已在来源正文里；pending：只在 Agent 的待接受修订里，接受后才算。
  state: z.enum(['confirmed', 'pending']),
  // Markdown 来源每处一行；其他文档类型（如画布卡片）没有正文位置，整篇一行并给出处数。
  referenceId: z.string().nullable(),
  referenceCount: PositiveIntegerSchema,
  // 跳过去时滚到来源里的这个根块；所在小节名。
  blockId: z.string().nullable(),
  section: z.string().nullable(),
  context: DocumentOccurrenceContextSchema.nullable(),
  // 已确认的引用所在段落有 Agent 的待处理修订，修订接受后这一处会被删掉。
  pendingRemoval: z.boolean(),
}).strict();
export const DocumentBacklinkMentionSchema = z.object({
  sourceDocumentId: z.string(), sourceTitle: z.string(), sourceNodeType: z.string(),
  blockId: z.string(), ordinal: NonNegativeIntegerSchema, section: z.string().nullable(),
  context: DocumentOccurrenceContextSchema,
  // 那一段有待处理修订时不能直接设为引用：修订是整段替换，接受后会冲掉新建的引用。
  linkable: z.boolean(),
}).strict();
export const DocumentBacklinkOccurrencesSchema = z.object({
  documentCount: NonNegativeIntegerSchema,
  references: z.array(DocumentBacklinkOccurrenceSchema),
  mentions: z.array(DocumentBacklinkMentionSchema),
  // 按哪个名字找的提及（文档名去掉扩展名，太短时为 null 不找）；跳过去时按同一个名字数第几处，才和列表对得上。
  mentionPhrase: z.string().nullable(),
  // 写到名字的地方太多时只列前一部分。
  mentionsTruncated: z.boolean(),
}).strict();
export const DocumentMentionLinkRequestSchema = DocumentReferencePresentationRequestSchema.extend({
  sourceDocumentId: NonEmptyStringSchema, blockId: NonEmptyStringSchema, ordinal: NonNegativeIntegerSchema,
}).strict();
/**
 * 设为引用的结果。pending_revision：那一段有待处理修订；mention_changed：那处文字已经改了（列表过期）；
 * unavailable：来源或目标已删除、移出项目。这几种都需要用户刷新或先处理，不是程序错误。
 */
export const DocumentMentionLinkResultSchema = z.object({ status: z.enum(['linked', 'pending_revision', 'mention_changed', 'unavailable']) }).strict();
export type DocumentMentionLinkResult = z.infer<typeof DocumentMentionLinkResultSchema>;
export type DocumentOccurrenceContext = z.infer<typeof DocumentOccurrenceContextSchema>;
export type DocumentBacklinkOccurrence = z.infer<typeof DocumentBacklinkOccurrenceSchema>;
export type DocumentBacklinkMention = z.infer<typeof DocumentBacklinkMentionSchema>;
export type DocumentBacklinkOccurrences = z.infer<typeof DocumentBacklinkOccurrencesSchema>;
export type DocumentMentionLinkRequest = z.infer<typeof DocumentMentionLinkRequestSchema>;
export type DocumentBacklinksRequest = z.input<typeof DocumentBacklinksRequestSchema>;
export type DocumentBacklinkSource = z.infer<typeof DocumentBacklinkSourceSchema>;
export type DocumentBacklinksPage = z.infer<typeof DocumentBacklinksPageSchema>;
