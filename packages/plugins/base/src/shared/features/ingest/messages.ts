import { JsonValueSchema } from '@app/schemas';
import { z } from 'zod';
import {
  BASE_INGEST_MODES,
  BASE_INGEST_RULE_STATUSES,
  type BaseColumnIngestSource,
  type BaseIngestBatchesListResult,
  type BaseIngestBatchReceipt,
  type BaseIngestColumnLockView,
  type BaseIngestColumnProjection,
  type BaseIngestReply,
  type BaseIngestRuleSpec,
  type BaseIngestRulesListResult,
  type BaseIngestRuleView,
  type BaseIngestSourcePauseResult,
  type BaseIngestSourceUnbindResult,
} from '../../definitions/ingest';
import { syncReceipt } from '../csv/messages';
import { strandedTasksSchema } from '../tasks/messages';

export const ingestChannel = 'base:ingest';

const id = z.string().trim().min(1).max(180);
const label = z.string().trim().min(1).max(120);
const container = z.strictObject({ containerId: z.string().trim().min(1).max(180) });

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
  callerKind: z.enum(['user', 'run', 'subrun', 'plugin', 'external', 'automation', 'unknown']),
  scheduled: z.strictObject({ taskId: z.string().min(1), runId: z.string().min(1) }).optional(),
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

export const ingestColumnProjectionSchema = z.strictObject({
  fieldId: z.string().min(1),
  label: z.string().nullable(),
  available: z.boolean(),
  locked: z.boolean(),
  lockActive: z.boolean(),
}) satisfies z.ZodType<BaseIngestColumnProjection>;

export const ingestRuleViewSchema = z.strictObject({
  tableId: z.string().min(1),
  ruleId: z.string().min(1),
  name: z.string().min(1),
  sourceId: z.string().min(1),
  sourceLabel: z.string().min(1).optional(),
  mode: ingestModeSchema,
  status: ingestRuleStatusSchema,
  revision: z.int().positive(),
  matchFieldId: z.string().min(1).nullable(),
  matchFieldLabel: z.string().nullable(),
  matchReadOnly: z.boolean(),
  writableFieldIds: z.array(z.string().min(1)),
  columns: z.array(ingestColumnProjectionSchema),
  invalidFieldIds: z.array(z.string().min(1)),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
}) satisfies z.ZodType<BaseIngestRuleView>;

export const ingestColumnLockViewSchema = z.strictObject({
  fieldId: z.string().min(1),
  label: z.string().nullable(),
  sourceId: z.string().min(1),
  sourceLabel: z.string().min(1).optional(),
  locked: z.boolean(),
  active: z.boolean(),
}) satisfies z.ZodType<BaseIngestColumnLockView>;

export const ingestMessageSchema = z.discriminatedUnion('op', [
  container.extend({
    op: z.literal('listRules'),
    sourceId: id.optional(),
    includeUnbound: z.boolean().optional(),
  }),
  container.extend({
    op: z.literal('listBatches'),
    sourceId: id.optional(),
    ruleKey: id.optional(),
    limit: z.int().min(1).max(200).optional(),
  }),
  container.extend({
    op: z.literal('enableRule'),
    ruleKey: id,
  }),
  container.extend({
    op: z.literal('pauseRule'),
    ruleKey: id,
  }),
  container.extend({
    op: z.literal('pauseSource'),
    sourceId: id,
  }),
  container.extend({
    op: z.literal('unbindSource'),
    sourceId: id,
  }),
]);
export type BaseIngestMessage = z.infer<typeof ingestMessageSchema>;

const ingestReplyOf = <T extends z.ZodTypeAny>(result: T) =>
  z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), result }),
    z.strictObject({
      ok: z.literal(false),
      code: z.string().min(1),
      message: z.string(),
    }),
  ]);

export const ingestRulesListReplySchema = ingestReplyOf(
  z.strictObject({
    tableId: z.string().min(1),
    rules: z.array(ingestRuleViewSchema),
    columnLocks: z.array(ingestColumnLockViewSchema),
  }) satisfies z.ZodType<BaseIngestRulesListResult>
) satisfies z.ZodType<BaseIngestReply<BaseIngestRulesListResult>>;

export const ingestBatchesListReplySchema = ingestReplyOf(
  z.strictObject({
    tableId: z.string().min(1),
    batches: z.array(ingestBatchReceiptSchema),
  }) satisfies z.ZodType<BaseIngestBatchesListResult>
) satisfies z.ZodType<BaseIngestReply<BaseIngestBatchesListResult>>;

export const ingestRuleReplySchema = ingestReplyOf(
  ingestRuleViewSchema
) satisfies z.ZodType<BaseIngestReply<BaseIngestRuleView>>;

export const ingestSourcePauseReplySchema = ingestReplyOf(
  z.strictObject({
    tableId: z.string().min(1),
    sourceId: z.string().min(1),
    pausedRuleIds: z.array(z.string().min(1)),
    rules: z.array(ingestRuleViewSchema),
  }) satisfies z.ZodType<BaseIngestSourcePauseResult>
) satisfies z.ZodType<BaseIngestReply<BaseIngestSourcePauseResult>>;

export const ingestSourceUnbindReplySchema = ingestReplyOf(
  z.strictObject({
    tableId: z.string().min(1),
    sourceId: z.string().min(1),
    unboundRuleIds: z.array(z.string().min(1)),
    releasedFieldIds: z.array(z.string().min(1)),
  }) satisfies z.ZodType<BaseIngestSourceUnbindResult>
) satisfies z.ZodType<BaseIngestReply<BaseIngestSourceUnbindResult>>;
