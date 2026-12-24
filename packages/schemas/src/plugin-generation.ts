import { z } from 'zod';
import { NonEmptyStringSchema, PositiveIntegerSchema } from './scalar-schemas';
import { IMAGE_GENERATION_MAX_REFERENCE_IMAGES } from './tools/image-generation';

const id = NonEmptyStringSchema.refine(value => value.trim().length > 0);
const promptText = NonEmptyStringSchema.refine(text => text.trim().length > 0);
const item = z.object({ id, prompt: promptText }).strict();
const image = item.extend({
  count: z.number().int().min(1).max(4),
  shape: z.discriminatedUnion('kind', [z.object({ kind: z.literal('size'), size: id }).strict(),
    z.object({ kind: z.literal('aspect_ratio'), aspectRatio: id }).strict()]),
  referenceAssetIds: z.array(id).max(IMAGE_GENERATION_MAX_REFERENCE_IMAGES).optional(),
}).strict();
const batch = z.object({ projectId: id, maxConcurrency: PositiveIntegerSchema });
export const PluginGenerationRequestSchema = z.discriminatedUnion('kind', [
  batch.extend({ kind: z.literal('text'), instructions: promptText.optional(), items: z.array(item).min(1) }).strict(),
  batch.extend({ kind: z.literal('image'), items: z.array(image).min(1) }).strict(),
]).refine(request => new Set(request.items.map(i => i.id)).size === request.items.length);

// Renderer 持有用途绑定，App Server 持有执行准入事实。内网接口只交换选中的身份和安全结论。
export const GenerationBindingQuerySchema = z.object({ text: id.optional(), image: id.optional() }).strict();
const unavailable = z.union([z.literal(false), z.enum(['capability_missing', 'route_missing', 'credential_missing'])]);
export const GenerationReadinessFactsSchema = z.object({
  text: z.union([z.literal(true), unavailable]),
  image: z.union([z.object({ shape: z.enum(['size', 'aspect_ratio']) }).strict(), unavailable]),
}).strict();
export type GenerationReadinessFacts = z.infer<typeof GenerationReadinessFactsSchema>;
