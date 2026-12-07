import { z } from 'zod';

// 这两个通道只由隔离 preload 调用，不能加入 renderer 通用 invoke 白名单。
export const GENERATION_BEGIN_CHANNEL = 'plugins:generation-begin';
export const GENERATION_DECIDE_CHANNEL = 'plugins:generation-decide';
export const GenerationPromptSchema = z.object({
  pluginName: z.string(), projectName: z.string(), kind: z.enum(['text', 'image']),
  itemCount: z.number().int().positive(), imageCount: z.number().int().nonnegative(),
}).strict();
export type GenerationPrompt = z.infer<typeof GenerationPromptSchema>;
export const GenerationReplySchema = z.discriminatedUnion('stage', [
  z.object({ stage: z.literal('result'), value: z.unknown() }).strict(),
  z.object({ stage: z.literal('confirm'), id: z.uuid(), prompt: GenerationPromptSchema }).strict(),
]);
export const GenerationDecisionSchema = z.object({
  id: z.uuid(), answer: z.object({ modelId: z.string().min(1).nullable() }).strict().nullable(),
}).strict();
export type GenerationDecision = z.infer<typeof GenerationDecisionSchema>;
