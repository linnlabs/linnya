import { z } from 'zod';
import { SemanticTargetSchema } from '@app/schemas/semantic-field-values';

export const generatedSource = z
  .object({
    kind: z.literal('generation'),
    batchId: z.string(),
    settingsRevision: z.number().int(),
    inputRevision: z.number().int(),
    modelId: z.string(),
  })
  .strict();
export const cellSource = z.union([
  generatedSource,
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('run'), runId: z.string(), toolCallId: z.string().optional() }),
]);
const failure = z.union([
  z.object({ kind: z.enum(['revision_conflict','claimed_by_other','claim_revoked']), id: z.string(), currentRevision: z.number() }),
  z.object({
    kind: z.literal('assertion_failed'),
    assertionIndex: z.number(),
    actual: z.number().nullable(),
  }),
  z.object({ kind: z.enum(['idempotency_conflict', 'invalid_batch_size', 'invalid_position','caller_unavailable']) }),
  z.object({ kind: z.literal('record_unavailable'), id: z.string() }),
  z.object({ kind: z.literal('container_unavailable'), containerId: z.string() }),
  z.object({
    kind: z.literal('target_unavailable'),
    fieldId: z.string(),
    target: SemanticTargetSchema,
  }),
  z.object({
    kind: z.enum(['invalid_cell', 'readonly_system_field', 'source_too_large']),
    fieldId: z.string(),
  }),
]);
export const batchReceipt = z.union([
  z.object({
    kind: z.literal('written'),
    receipts: z.array(z.object({ id: z.string(), revision: z.number() })),
  }),
  z.object({ kind: z.literal('rejected'), changeIndex: z.number().nullable(), failure }),
]);
