import { JsonValueSchema } from '@app/schemas';
import { z } from 'zod';
import { taskRow } from '../tasks/messages';
import { BASE_COLUMN_TYPE_IDS } from '../../definitions/columnTypes';
import { CSV_CREATE_TYPES, CSV_PERCENT_READINGS } from '../../definitions/csv';
import type { BaseCsvImportRequest, BaseCsvImportUndo, BaseCsvPreview } from '../../definitions/csv';
export const csvProgress = 'base:csv-progress';
export const csvChannel = 'base:csv';
const container = z.strictObject({ containerId: z.string().min(1) });
export const csvFields = z.record(z.string().min(1), z.string().min(1).nullable());
export const csvCreateTypes = z.record(z.string().min(1), z.enum(CSV_CREATE_TYPES));
export const csvPercentPlain = z.record(z.string().min(1), z.enum(CSV_PERCENT_READINGS));
const source = container.extend({
  text: z.string(),
  match: z.string().min(1).optional(),
  fields: csvFields.optional(),
  createTypes: csvCreateTypes.optional(),
  percentPlain: csvPercentPlain.optional(),
});
const importRequest = source.extend({
  viewId: z.string().optional(),
  key: z.string().min(1).max(180),
  expectedRevision: z.int().nonnegative(),
  skipInvalidRows: z.boolean().optional(),
  createColumns: z.array(z.string()),
}) satisfies z.ZodType<BaseCsvImportRequest>;
export const csvMessage = z.discriminatedUnion('op', [
  container.extend({
    op: z.literal('export'),
    targetToken: z.string().min(1),
    key: z.string().min(1).max(180),
    viewId: z.string().optional(),
  }),
  container.extend({
    op: z.enum(['cancel', 'status', 'release']),
    key: z.string().min(1).max(180),
  }),
  source.extend({ op: z.literal('preview') }),
  importRequest.extend({ op: z.literal('import') }),
]);
const csvIssue = z.object({
  row: z.int(),
  reason: z.string(),
  matchValue: z.union([z.string(), z.number()]).optional(),
  column: z.string(),
  code: z.string().optional(),
  value: z.string().optional(),
  records: z.array(z.object({ rowId: z.string(), title: z.string().nullable() })).optional(),
  line: z.int().optional(),
  claim: taskRow.shape.handler,
});
export const skippedRow = csvIssue.partial({ column: true }).extend({
  issues: z.array(csvIssue).optional(),
});
const cellLocation = z.object({
  row: z.int(),
  matchValue: z.union([z.string(), z.number()]),
  column: z.string(),
});
// 旧幂等回执没有这几项，不根据已经改过的表反推当时的来源。
export const syncReceipt = z.object({
  conflictCount: z.int().optional(),
  approvalRequiredCount: z.int().optional(),
  skippedCells: z.array(csvIssue).optional(),
  matchedCount: z.int().optional(),
  changedCount: z.int().optional(),
  userOverwritesTotal: z.int().optional(),
  userOverwritesTruncated: z.boolean().optional(),
  userOverwrites: z.array(cellLocation).optional(),
});

export const csvPreview = syncReceipt.extend({
  revision: z.number(),
  targets: z.array(
    z.object({
      fieldId: z.string(),
      label: z.string(),
      type: z.enum(BASE_COLUMN_TYPE_IDS),
      unique: z.boolean().optional(),
    })
  ),
  count: z.number(),
  columns: z.array(
    z.object({
      name: z.string(),
      fieldId: z.string().nullable(),
      type: z.enum(BASE_COLUMN_TYPE_IDS),
      action: z.enum(['match', 'createOrSkip', 'skip']),
      plainPercentCells: z.number(),
    })
  ),
  sample: z.array(z.array(z.string())),
  invalidCells: z.number(),
  issuesTotal: z.int().optional(),
  updatedCount: z.int().optional(),
  createdCount: z.int().optional(),
  issues: z.array(csvIssue),
}) satisfies z.ZodType<BaseCsvPreview>;
export const exportedCsv = z.object({
  fileName: z.string(),
  count: z.number(),
  unresolvedAssetIds: z.array(z.string()),
});
const csvUndoCreatedRow = z.object({
  rowId: z.string().min(1),
  version: z.int().nonnegative(),
});
const csvUndoUpdatedCell = z.object({
  rowId: z.string().min(1),
  columnId: z.string().min(1),
  beforeValue: JsonValueSchema,
  afterValue: JsonValueSchema,
  baseVersion: z.int().nonnegative(),
  version: z.int().nonnegative(),
});
export const csvImportUndo = z.object({
  createdRows: z.array(csvUndoCreatedRow),
  updatedCells: z.array(csvUndoUpdatedCell),
}) satisfies z.ZodType<BaseCsvImportUndo>;

export const csvImportResult = syncReceipt.extend({
  ok: z.boolean(),
  code: z.string().optional(),
  updatedCount: z.int().optional(),
  createdCount: z.int().optional(),
  committed: z.number(),
  total: z.number(),
  message: z.string().optional(),
  skipped: z.array(skippedRow),
  failedRow: z.number().nullable().optional(),
  /** 仅界面导入且记录数未超过 CSV_UNDO_MAX_ROWS 时返回，不持久化到导入断点表。 */
  undo: csvImportUndo.optional(),
});

export const csvTransferStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('finished'), result: z.union([csvImportResult, exportedCsv]) }),
  z.object({ state: z.literal('failed'), message: z.string() }),
]);
