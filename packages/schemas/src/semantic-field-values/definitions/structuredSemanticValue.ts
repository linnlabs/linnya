import { z } from 'zod';
import { NonEmptyStringSchema } from '../../scalar-schemas';
import { HostFileLocatorSchema } from '../../file-locator';
import { ScheduledTaskScheduleSchema } from '../../scheduled-tasks';

const id = NonEmptyStringSchema;
export const SemanticTargetSchema = z.object({ kind: z.enum(['document', 'record']), id }).strict();
export const StructuredSemanticValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('files'), locators: z.array(HostFileLocatorSchema).readonly() }).strict(),
  z
    .object({ kind: z.literal('relation'), targets: z.array(SemanticTargetSchema).readonly() })
    .strict(),
  z
    .object({
      kind: z.literal('assets'),
      assetIds: z.array(id).readonly(),
      selectedAssetId: id.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('actor'),
      actor: z.union([
        z.object({ kind: z.enum(['user', 'agent']), id }).strict(),
        z.object({ kind: z.enum(['external', 'automation', 'plugin']) }).strict(),
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('schedule'),
      schedule: ScheduledTaskScheduleSchema.nullable(),
      nextAt: z.number().int().nullable(),
    })
    .strict(),
]);
export type StructuredSemanticValue = z.infer<typeof StructuredSemanticValueSchema>;
export type SemanticTarget = z.infer<typeof SemanticTargetSchema>;
