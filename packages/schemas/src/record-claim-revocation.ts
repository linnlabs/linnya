import { z } from 'zod';

export const RECORD_CLAIM_REVOCATION_CHANNEL = 'plugins:record-claim-revocation';
export const RECORD_CLAIM_REVOCATION_INPUT_SOURCE = 'record_claim_revocation';

export function isClaimRevocationNotice(metadata: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return metadata?.input_source === RECORD_CLAIM_REVOCATION_INPUT_SOURCE;
}

export const RECORD_CLAIM_NOTICE_MAX_LENGTH = 500;
const RecordClaimRevocationOptionsSchema = z.object({
  notice: z.string().trim().min(1).max(RECORD_CLAIM_NOTICE_MAX_LENGTH).optional(),
  stopActiveRun: z.boolean().optional(),
});
export type RecordClaimRevocationOptions = z.infer<typeof RecordClaimRevocationOptionsSchema>;

export const RecordClaimRevocationTargetSchema = z.object({
  projectId: z.string().min(1), id: z.string().min(1), expectedRevision: z.number().int().nonnegative(),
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
