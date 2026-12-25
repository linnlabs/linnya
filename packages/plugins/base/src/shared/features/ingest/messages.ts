import { JsonValueSchema } from '@app/schemas';
import { z } from 'zod';
import {
  BASE_INGEST_MODES,
  BASE_INGEST_RULE_STATUSES,
  type BaseColumnIngestSource,
  type BaseIngestBatchReceipt,
  type BaseIngestRuleSpec,
} from '../../definitions/ingest';
import { syncReceipt } from '../csv/messages';
import { strandedTasksSchema } from '../tasks/messages';

const id = z.string().trim().min(1).max(180);
const label = z.string().trim().min(1).max(120);

export const columnIngestSourceSchema = z.strictObject({
  sourceId: id,
  sourceLabel: label.optional(),
  locked: z.boolean(),
  active: z.boolean(),
}) satisfies z.ZodType<BaseColumnIngestSource>;

export const ingestModeSchema = z.enum(BASE_INGEST_MODES);
export const ingestRuleStatusSchema = z.enum(BASE_INGEST_RULE_STATUSES);

export const ingestRuleSpecSchema = z.strictObject({
  ruleId: id.optional(),
  name: label,
  sourceId: id,
  sourceLabel: label.optional(),
  mode: ingestModeSchema,
  matchField: z.string().trim().min(1).nullable().optional(),
  writableFields: z.array(z.string().trim().min(1)).min(1),
  columnLocks: z.record(z.string().trim().min(1), z.boolean()).optional(),
}) satisfies z.ZodType<BaseIngestRuleSpec>;

const ingestRowSchema = z.record(z.string().min(1), JsonValueSchema);

/**
 * 显式区分行数组与无数据批次：接受 `[...]` 或 `{ "rows": [...] }`。
 * 空数组 `[]` 与 `{ "rows": [] }` 均为显式无数据批次；空对象 `{}` 等未知形状一律拒绝。
 */
export const ingestPayloadSchema = z.union([
  z.array(ingestRowSchema).transform(rows => ({ rows })),
  z.strictObject({ rows: z.array(ingestRowSchema) }),
]);

export const ingestBatchProvenanceSchema = z.strictObject({
  sourceId: z.string().min(1),
  sourceLabel: z.string().min(1).optional(),
  ruleId: z.string().min(1),
  ruleName: z.string().min(1),
  ruleRevision: z.int().positive(),
  callerKind: z.enum(['user', 'run', 'subrun', 'plugin', 'external', 'unknown']),
  conversationId: z.string().nullable(),
  agentRunId: z.string().nullable(),
  agentId: z.string().nullable(),
  externalSender: z
    .strictObject({
      entry: z.string().min(1),
      name: z.string().min(1).optional(),
    })
    .optional(),
});

export const ingestBatchReceiptSchema = syncReceipt.extend({
  tableId: z.string().min(1),
  batchId: z.string().min(1),
  mode: ingestModeSchema,
  status: z.literal('committed'),
  noData: z.boolean(),
  committedAt: z.int().nonnegative(),
  provenance: ingestBatchProvenanceSchema,
  totalRows: z.int().nonnegative(),
  committed: z.int().nonnegative(),
  createdCount: z.int().nonnegative(),
  updatedCount: z.int().nonnegative(),
  changedCount: z.int().nonnegative(),
  unchangedCount: z.int().nonnegative(),
  strandedTasks: strandedTasksSchema.optional(),
  receipts: z.array(
    z.strictObject({
      id: z.string().min(1),
      revision: z.int().nonnegative(),
      op: z.enum(['add', 'set']),
    })
  ),
}) satisfies z.ZodType<BaseIngestBatchReceipt>;
