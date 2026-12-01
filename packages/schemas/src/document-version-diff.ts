import * as z from 'zod';
import { JsonValueSchema } from './json-value';

export const DOCUMENT_DIFF_DOMAIN_SUMMARY_MAX_BYTES = 64 * 1024;
export const DOCUMENT_DIFF_INLINE_MAX_BYTES = 48 * 1024;

const utf8Encoder = new TextEncoder();

export const DocumentDiffModeSchema = z.enum(['normalized', 'raw']);
export type DocumentDiffMode = z.infer<typeof DocumentDiffModeSchema>;

export const DocumentDiffLineEndingPolicySchema = z.enum(['normalize', 'preserve']);
export type DocumentDiffLineEndingPolicy = z.infer<typeof DocumentDiffLineEndingPolicySchema>;

export const DocumentVersionDiffFailureCodeSchema = z.enum([
  'document_not_found',
  'plugin_unavailable',
  'diff_unsupported',
  'no_previous_version',
  'version_not_found',
  'invalid_version_range',
  'version_corrupt',
  'mode_unsupported',
  'diff_budget_exceeded',
  'output_unwritable',
]);
export type DocumentVersionDiffFailureCode = z.infer<typeof DocumentVersionDiffFailureCodeSchema>;

/** 独立于 History 面板摘要的保留版本条目（支持透传 owner 真实的产生原因原值）。 */
export const DocumentDiffVersionEntrySchema = z.object({
  versionId: z.string().min(1),
  order: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  isCurrent: z.boolean(),
  restoredFrom: z.object({
    versionId: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
  }).strict().optional(),
  revisionKind: z.string().min(1).max(64).optional(),
}).strict();
export type DocumentDiffVersionEntry = z.infer<typeof DocumentDiffVersionEntrySchema>;

/** 严格有界的文档领域结构化摘要信封（UTF-8 <= 64 KiB，仅允许纯 JSON 值）。 */
export const DocumentDiffDomainSummarySchema = z.object({
  kind: z.string().min(1).max(128),
  schemaVersion: z.number().int().positive(),
  truncated: z.boolean(),
  totalItemCount: z.number().int().nonnegative(),
  omittedItemCount: z.number().int().nonnegative(),
  payload: JsonValueSchema,
}).strict().superRefine((value, ctx) => {
  const byteLength = utf8Encoder.encode(JSON.stringify(value)).byteLength;
  if (byteLength > DOCUMENT_DIFF_DOMAIN_SUMMARY_MAX_BYTES) {
    ctx.addIssue({
      code: 'custom',
      message: `domainSummary exceeds ${DOCUMENT_DIFF_DOMAIN_SUMMARY_MAX_BYTES}-byte limit (got ${byteLength})`,
    });
  }
});
export type DocumentDiffDomainSummary = z.infer<typeof DocumentDiffDomainSummarySchema>;

export const DocumentDiffStatsSchema = z.object({
  changed: z.boolean(),
  addedLines: z.number().int().nonnegative(),
  removedLines: z.number().int().nonnegative(),
  hunkCount: z.number().int().nonnegative(),
  lineEndingChanged: z.boolean(),
  fromTrailingNewline: z.boolean(),
  toTrailingNewline: z.boolean(),
  fromLines: z.number().int().nonnegative(),
  toLines: z.number().int().nonnegative(),
  normalizedLineEndings: z.boolean(),
}).strict();
export type DocumentDiffStats = z.infer<typeof DocumentDiffStatsSchema>;

export const DocumentDiffOutputSchema = z.object({
  mode: z.enum(['inline', 'file']),
  inlineText: z.string().optional(),
  truncated: z.boolean(),
  totalBytes: z.number().int().nonnegative(),
  displayedBytes: z.number().int().nonnegative(),
  filePath: z.string().min(1).optional(),
  fileName: z.string().min(1).optional(),
}).strict();
export type DocumentDiffOutput = z.infer<typeof DocumentDiffOutputSchema>;

export const DocumentVersionHistoryReportSchema = z.object({
  documentPath: z.string().min(1),
  documentId: z.string().min(1),
  docType: z.string().min(1),
  totalRetainedCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  versions: z.array(DocumentDiffVersionEntrySchema),
  supportedModes: z.array(DocumentDiffModeSchema).min(1),
  hasPendingChanges: z.boolean().optional(),
}).strict();
export type DocumentVersionHistoryReport = z.infer<typeof DocumentVersionHistoryReportSchema>;

export const DocumentVersionDiffReportSchema = z.object({
  documentPath: z.string().min(1),
  documentId: z.string().min(1),
  docType: z.string().min(1),
  mode: DocumentDiffModeSchema,
  lineEndingPolicy: DocumentDiffLineEndingPolicySchema,
  comparedScope: z.string().min(1),
  equivalenceNotice: z.string().min(1),
  from: DocumentDiffVersionEntrySchema,
  to: DocumentDiffVersionEntrySchema,
  stats: DocumentDiffStatsSchema,
  domainSummary: DocumentDiffDomainSummarySchema.optional(),
  output: DocumentDiffOutputSchema,
  hasPendingChanges: z.boolean().optional(),
  notice: z.string().min(1).optional(),
}).strict();
export type DocumentVersionDiffReport = z.infer<typeof DocumentVersionDiffReportSchema>;
