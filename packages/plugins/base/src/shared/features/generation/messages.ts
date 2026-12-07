import { z } from 'zod';
import type {
  BaseGenerationSettings,
  BaseGenerationStart,
  BaseGenerationProgress,
  BaseStalePage,
} from '../../definitions/generation';

export const generationChannel = 'base:generation';
const id = z.string().min(1);
const ids = z
  .array(id)
  .nonempty()
  .refine(list => new Set(list).size === list.length);
const count = z.int().positive().max(500);
const template = { template: z.string().trim().min(1), inputColumnIds: ids };
export const settingsSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text'), ...template }),
  z.strictObject({
    kind: z.literal('image'),
    ...template,
    count: z.int().min(1).max(4),
    shape: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('size'), size: id }),
      z.strictObject({ kind: z.literal('aspect_ratio'), aspectRatio: id }),
    ]),
    referenceColumnId: id.optional(),
    referenceFieldId: id.optional(),
  }),
]) satisfies z.ZodType<BaseGenerationSettings>;
export const generationDefinition = z.strictObject({
  revision: z.int().positive(),
  settings: settingsSchema,
});
const table = { containerId: id };
const target = { ...table, columnId: id };
const batch = { ...table, batchId: id };
const scope = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sample'), limit: count.optional() }),
  z.strictObject({ kind: z.literal('regenerateCell'), rowId: id }),
  z.strictObject({ kind: z.literal('selected'), rowIds: ids.max(500) }),
  z.strictObject({ kind: z.enum(['all', 'empty', 'stale']) }),
]);
export const generationMessage = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('configure'),
    ...target,
    expectedLayoutRevision: z.int().nonnegative(),
    settings: settingsSchema,
  }),
  z.strictObject({ op: z.literal('submit'), ...target, viewId: id.optional(), scope }),
  z.strictObject({
    op: z.literal('stale'),
    ...target,
    viewId: id.optional(),
    offset: z.int().nonnegative(),
    limit: count,
  }),
  z.strictObject({ op: z.literal('retry'), ...batch, rowIds: ids.max(500) }),
  z.strictObject({ op: z.literal('cancelItem'), ...batch, rowId: id }),
  z.strictObject({ op: z.enum(['stop', 'progress', 'release']), ...batch }),
]);
export type GenerationMessage = z.infer<typeof generationMessage>;
export const generationItem = z.discriminatedUnion('state', [
  z.strictObject({ id, state: z.enum(['queued', 'running', 'completed']) }),
  z.strictObject({
    id,
    state: z.literal('skipped'),
    reason: z.enum(['manual_value', 'row_changed', 'row_unavailable', 'settings_changed']),
  }),
  z.strictObject({
    id,
    state: z.literal('failed'),
    reason: z.enum([
      'text_generation.model_not_configured',
      'image_generation.model_not_configured',
      'cancelled',
      'network',
      'provider_rejected',
      'invalid_response',
      'writeback_failed',
    ]),
  }),
]);
export const generationProgress = z.strictObject({
  state: z.enum(['running', 'finished', 'stopped', 'consecutive_failures']),
  items: z.array(generationItem),
}) satisfies z.ZodType<BaseGenerationProgress>;
export const generationStart = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('started'), batchId: id }),
  z.strictObject({ status: z.literal('nothing_to_generate'), items: z.array(generationItem) }),
  z.strictObject({ status: z.enum(['cancelled', 'invalid_request', 'user_interface_required']) }),
]) satisfies z.ZodType<BaseGenerationStart>;
export const stalePage = z.strictObject({
  rows: z.array(
    z.strictObject({ rowId: id, inputsChanged: z.boolean(), settingsChanged: z.boolean() })
  ),
  nextOffset: z.int().nullable(),
}) satisfies z.ZodType<BaseStalePage>;
