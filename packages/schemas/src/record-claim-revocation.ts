import { z } from 'zod';

export const RECORD_CLAIM_REVOCATION_CHANNEL = 'plugins:record-claim-revocation';
export const RecordClaimRevocationTargetSchema = z.object({
  projectId: z.string().min(1), id: z.string().min(1), expectedRevision: z.number().int().nonnegative(),
}).strict();
export type RecordClaimRevocationTarget = z.infer<typeof RecordClaimRevocationTargetSchema>;
