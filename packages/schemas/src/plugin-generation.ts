import { z } from 'zod';
import { IMAGE_GENERATION_MAX_REFERENCE_IMAGES } from './tools/image-generation';

const id = z.string().min(1).refine(value => value.trim().length > 0);
const item = z.object({ id, prompt: z.string().min(1).refine(text => text.trim().length > 0) }).strict();
const image = item.extend({
  count: z.number().int().min(1).max(4),
  shape: z.discriminatedUnion('kind', [z.object({ kind: z.literal('size'), size: id }).strict(),
    z.object({ kind: z.literal('aspect_ratio'), aspectRatio: id }).strict()]),
  referenceAssetIds: z.array(id).max(IMAGE_GENERATION_MAX_REFERENCE_IMAGES).optional(),
}).strict();
const batch = z.object({ projectId: id, maxConcurrency: z.number().int().positive() });
export const PluginGenerationRequestSchema = z.discriminatedUnion('kind', [
  batch.extend({ kind: z.literal('text'), items: z.array(item).min(1) }).strict(),
  batch.extend({ kind: z.literal('image'), items: z.array(image).min(1) }).strict(),
]).refine(request => new Set(request.items.map(i => i.id)).size === request.items.length);
