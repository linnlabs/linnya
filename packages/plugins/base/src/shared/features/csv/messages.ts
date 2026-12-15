import { z } from 'zod';
import { BASE_COLUMN_TYPE_IDS } from '../../definitions/columnTypes';
import { CSV_CREATE_TYPES, CSV_PERCENT_READINGS } from '../../definitions/csv';
import type { BaseCsvPreview, BaseCsvImportRequest } from '../../definitions/csv';
export const csvProgress = 'base:csv-progress';
export const csvChannel = 'base:csv';
const container = z.strictObject({ containerId: z.string().min(1) });
export const csvFields = z.record(z.string().min(1), z.string().min(1).nullable());
export const csvCreateTypes = z.record(z.string().min(1), z.enum(CSV_CREATE_TYPES));
export const csvPercentPlain = z.record(z.string().min(1), z.enum(CSV_PERCENT_READINGS));
const source = container.extend({
  text: z.string(),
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
  container.extend({ op: z.enum(['cancel', 'status', 'release']), key: z.string().min(1).max(180) }),
  source.extend({ op: z.literal('preview') }),
  importRequest.extend({ op: z.literal('import') }),
]);
export const csvPreview = z.object({
  revision: z.number(),
  targets: z.array(
    z.object({ fieldId: z.string(), label: z.string(), type: z.enum(BASE_COLUMN_TYPE_IDS) })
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
  conflictCount: z.int().optional(),
  updatedCount: z.int().optional(),
  createdCount: z.int().optional(),
  issues: z.array(z.object({ code: z.string().optional(), row: z.number(), column: z.string(), reason: z.string() })),
}) satisfies z.ZodType<BaseCsvPreview>;
export const exportedCsv = z.object({
  fileName: z.string(),
  count: z.number(),
  unresolvedAssetIds: z.array(z.string()),
});
export const csvImportResult = z.object({
  ok: z.boolean(),
  code: z.string().optional(),
  conflictCount: z.int().optional(),
  updatedCount: z.int().optional(),
  createdCount: z.int().optional(),
  committed: z.number(),
  total: z.number(),
  message: z.string().optional(),
  skipped: z.array(z.object({ row: z.int(), reason: z.string() })),
  failedRow: z.number().nullable().optional(),
});

export const csvTransferStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('finished'), result: z.union([csvImportResult, exportedCsv]) }),
  z.object({ state: z.literal('failed'), message: z.string() }),
]);
