import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

export const RECORD_CLAIM_REVOCATION_CHANNEL = 'plugins:record-claim-revocation';

export const RECORD_CLAIM_NOTICE_MAX_LENGTH = 500;
const RecordClaimRevocationOptionsSchema = z.object({
  notice: TrimmedStringSchema.max(RECORD_CLAIM_NOTICE_MAX_LENGTH).optional(),
  stopActiveRun: z.boolean().optional(),
});
export type RecordClaimRevocationOptions = z.infer<typeof RecordClaimRevocationOptionsSchema>;

export const RecordClaimRevocationTargetSchema = z.object({
  projectId: NonEmptyStringSchema, id: NonEmptyStringSchema, expectedRevision: NonNegativeIntegerSchema,
  ...RecordClaimRevocationOptionsSchema.shape,
}).strict();
export type RecordClaimRevocationTarget = z.infer<typeof RecordClaimRevocationTargetSchema>;

export const RecordClaimRevocationTargetsSchema = z.union([
  RecordClaimRevocationTargetSchema,
  z.array(RecordClaimRevocationTargetSchema).min(1).refine(
    targets => new Set(targets.map(target => target.id)).size === targets.length,
    'Each record can appear only once in a claim revocation request',
  ),
]);
export type RecordClaimRevocationTargets = RecordClaimRevocationTarget | readonly RecordClaimRevocationTarget[];
