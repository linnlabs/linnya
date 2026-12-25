import { z } from 'zod';
import {
  NonEmptyStringSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  TrimmedStringSchema,
} from './scalar-schemas';
import { MarkdownRevisionCommitSchema } from './markdown-revisions';

/**
 * 抽成新笔记：把 Markdown 文档里的一节（选中标题时，到下一个同级或更高标题之前）或一块移到一篇新笔记。
 * 范围规则与段落/小节引用相同。Host 内部合同，只给编辑器的块菜单用。
 */
export const MarkdownBlockExtractionRequestSchema = z.object({
  projectId: NonEmptyStringSchema,
  documentId: NonEmptyStringSchema,
  blockId: NonEmptyStringSchema,
}).strict();

/**
 * 不能抽的原因，都需要用户先处理：
 * pending_revision：要抽的块里有 Agent 的待处理修订；
 * referencing_pending_revision：指向这一节的某处引用所在段落有待处理修订，或修订里有指向这一节的引用（title 为那篇文档名）；
 * whole_document：这一节就是整篇正文，没有可抽的意义。
 */
export const MarkdownBlockExtractionBlockerSchema = z.discriminatedUnion('reason', [
  z.object({ reason: z.literal('pending_revision') }).strict(),
  z.object({ reason: z.literal('referencing_pending_revision'), documentId: z.string(), title: z.string() }).strict(),
  z.object({ reason: z.literal('whole_document') }).strict(),
]);

const ExpectedSourceSchema = MarkdownRevisionCommitSchema.pick({ expectedVersionNumber: true, expectedPending: true });

export const MarkdownBlockExtractionPreviewSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    kind: z.enum(['section', 'block']),
    // 选中块的文字：标题文字或段首。
    label: z.string(),
    // 抽到哪一块之前（它的标题文字或段首）；抽到文末时为 null。
    endBefore: z.string().nullable(),
    blockCount: PositiveIntegerSchema,
    // 一起抽走的下级小节标题。
    subsections: z.array(z.string()),
    suggestedName: z.string(),
    // 抽走部分以外（别的文档、原文其他段落）指向这一节或其中段落的引用数，抽出后改为指向新笔记。
    referenceCount: NonNegativeIntegerSchema,
    annotationCount: NonNegativeIntegerSchema,
  }).merge(ExpectedSourceSchema).strict(),
  z.object({ status: z.literal('blocked'), blocker: MarkdownBlockExtractionBlockerSchema }).strict(),
  z.object({ status: z.literal('unavailable') }).strict(),
]);

export const MarkdownBlockExtractionCommitSchema = MarkdownBlockExtractionRequestSchema.extend({
  name: TrimmedStringSchema.max(255),
  parentFolderId: NonEmptyStringSchema.nullable(),
  // reference：原处留一段指向新笔记的引用；nothing：原处什么都不留。
  keep: z.enum(['reference', 'nothing']),
}).merge(ExpectedSourceSchema).strict();

/**
 * 抽出结果。changed：原文在预览之后有改动，要按最新内容重新确认；name_taken：所选文件夹里已有同名文档；
 * folder_unavailable：所选文件夹已删除或不在这个项目；unavailable：原文已删除、移出项目或那一块已不在。
 */
export const MarkdownBlockExtractionResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('extracted'), documentId: z.string() }).strict(),
  z.object({ status: z.literal('changed') }).strict(),
  z.object({ status: z.literal('name_taken') }).strict(),
  z.object({ status: z.literal('folder_unavailable') }).strict(),
  z.object({ status: z.literal('blocked'), blocker: MarkdownBlockExtractionBlockerSchema }).strict(),
  z.object({ status: z.literal('unavailable') }).strict(),
]);

export type MarkdownBlockExtractionRequest = z.infer<typeof MarkdownBlockExtractionRequestSchema>;
export type MarkdownBlockExtractionBlocker = z.infer<typeof MarkdownBlockExtractionBlockerSchema>;
export type MarkdownBlockExtractionPreview = z.infer<typeof MarkdownBlockExtractionPreviewSchema>;
export type MarkdownBlockExtractionCommit = z.infer<typeof MarkdownBlockExtractionCommitSchema>;
export type MarkdownBlockExtractionResult = z.infer<typeof MarkdownBlockExtractionResultSchema>;
