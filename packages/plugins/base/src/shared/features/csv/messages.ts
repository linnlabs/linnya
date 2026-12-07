import { z } from 'zod';
import { BASE_COLUMN_TYPE_IDS } from '../../definitions/columnTypes';
import type { BaseCsvPreview, BaseCsvImportRequest } from '../../definitions/csv';
export const csvProgress = 'base:csv-progress';
export const csvChannel = 'base:csv';
const container = z.strictObject({ containerId: z.string().min(1) });
const source = container.extend({ text: z.string() });
const importRequest = source.extend({
  viewId: z.string().optional(),
  key: z.string().min(1).max(180),
  expectedRevision: z.int().nonnegative(),
  createColumns: z.array(z.string()),
}) satisfies z.ZodType<BaseCsvImportRequest>;
export const csvMessage = z.discriminatedUnion('op', [
  container.extend({
    op: z.literal('export'),
    targetToken: z.string().min(1),
    viewId: z.string().optional(),
  }),
  container.extend({ op: z.literal('cancel'), key: z.string() }),
  source.extend({ op: z.literal('preview') }),
  importRequest.extend({ op: z.literal('import') }),
]);
export const csvPreview = z.object({
  revision: z.number(),
  count: z.number(),
  columns: z.array(
    z.object({
      name: z.string(),
      fieldId: z.string().nullable(),
      type: z.enum(BASE_COLUMN_TYPE_IDS),
      action: z.enum(['match', 'createOrSkip', 'skip']),
    })
  ),
  sample: z.array(z.array(z.string())),
  invalidCells: z.number(),
  issues: z.array(z.object({ row: z.number(), column: z.string(), reason: z.string() })),
}) satisfies z.ZodType<BaseCsvPreview>;
export const exportedCsv = z.object({
  fileName: z.string(),
  count: z.number(),
  unresolvedAssetIds: z.array(z.string()),
});
export const csvImportResult = z.object({
  ok: z.boolean(),
  committed: z.number(),
  total: z.number(),
  message: z.string().optional(),
  failedRow: z.number().nullable().optional(),
});
