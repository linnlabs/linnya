import { z } from 'zod';
import { NonEmptyStringSchema } from '../scalar-schemas';

/** 只证明引语属于本次已接纳的用户角色文本，不认证真人、事实或作者推论。 */
export const RunInputQuoteSchema = z.object({
  conversationId: NonEmptyStringSchema,
  agentRunId: NonEmptyStringSchema,
  inputEventId: NonEmptyStringSchema,
  inputRunId: NonEmptyStringSchema,
  textSha256: z.string().regex(/^[a-f0-9]{64}$/),
  quote: NonEmptyStringSchema.max(2000),
}).strict();
export type RunInputQuote = z.infer<typeof RunInputQuoteSchema>;
