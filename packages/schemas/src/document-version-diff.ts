import * as z from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from './scalar-schemas';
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
  versionId: NonEmptyStringSchema,
  order: PositiveIntegerSchema,
  createdAt: NonNegativeIntegerSchema,
  isCurrent: z.boolean(),
  restoredFrom: z.object({
    versionId: NonEmptyStringSchema,
    createdAt: NonNegativeIntegerSchema,
  }).strict().optional(),
  revisionKind: NonEmptyStringSchema.max(64).optional(),
}).strict();
export type DocumentDiffVersionEntry = z.infer<typeof DocumentDiffVersionEntrySchema>;

/** 严格有界的文档领域结构化摘要信封（UTF-8 <= 64 KiB，仅允许纯 JSON 值）。 */
export const DocumentDiffDomainSummarySchema = z.object({
  kind: NonEmptyStringSchema.max(128),
  schemaVersion: PositiveIntegerSchema,
  truncated: z.boolean(),
  totalItemCount: NonNegativeIntegerSchema,
  omittedItemCount: NonNegativeIntegerSchema,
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
  addedLines: NonNegativeIntegerSchema,
  removedLines: NonNegativeIntegerSchema,
  hunkCount: NonNegativeIntegerSchema,
  lineEndingChanged: z.boolean(),
  fromTrailingNewline: z.boolean(),
  toTrailingNewline: z.boolean(),
  fromLines: NonNegativeIntegerSchema,
  toLines: NonNegativeIntegerSchema,
  normalizedLineEndings: z.boolean(),
}).strict();
export type DocumentDiffStats = z.infer<typeof DocumentDiffStatsSchema>;

export const DocumentDiffOutputSchema = z.object({
  mode: z.enum(['inline', 'file']),
  inlineText: z.string().optional(),
  truncated: z.boolean(),
  totalBytes: NonNegativeIntegerSchema,
  displayedBytes: NonNegativeIntegerSchema,
  filePath: NonEmptyStringSchema.optional(),
  fileName: NonEmptyStringSchema.optional(),
}).strict();
export type DocumentDiffOutput = z.infer<typeof DocumentDiffOutputSchema>;

export const DocumentVersionHistoryReportSchema = z.object({
  documentPath: NonEmptyStringSchema,
  documentId: NonEmptyStringSchema,
  docType: NonEmptyStringSchema,
  totalRetainedCount: NonNegativeIntegerSchema,
  truncated: z.boolean(),
  versions: z.array(DocumentDiffVersionEntrySchema),
  supportedModes: z.array(DocumentDiffModeSchema).min(1),
  hasPendingChanges: z.boolean().optional(),
}).strict();
export type DocumentVersionHistoryReport = z.infer<typeof DocumentVersionHistoryReportSchema>;

export const DocumentVersionDiffReportSchema = z.object({
  documentPath: NonEmptyStringSchema,
  documentId: NonEmptyStringSchema,
  docType: NonEmptyStringSchema,
  mode: DocumentDiffModeSchema,
  lineEndingPolicy: DocumentDiffLineEndingPolicySchema,
  comparedScope: NonEmptyStringSchema,
  equivalenceNotice: NonEmptyStringSchema,
  from: DocumentDiffVersionEntrySchema,
  to: DocumentDiffVersionEntrySchema,
  stats: DocumentDiffStatsSchema,
  domainSummary: DocumentDiffDomainSummarySchema.optional(),
  output: DocumentDiffOutputSchema,
  hasPendingChanges: z.boolean().optional(),
  notice: NonEmptyStringSchema.optional(),
}).strict();
export type DocumentVersionDiffReport = z.infer<typeof DocumentVersionDiffReportSchema>;
