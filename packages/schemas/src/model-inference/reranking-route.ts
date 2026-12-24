import { z } from 'zod';
import { TrimmedStringSchema } from '../scalar-schemas';

export const ModelRerankingRouteSchema = z.object({
  api_surface: z.literal('cohere_rerank'),
  capability_id: z.literal('ai-sdk:cohere-compatible-reranking'),
  endpoint_id: TrimmedStringSchema,
  endpoint_model_id: TrimmedStringSchema,
  base_url: TrimmedStringSchema.transform(value => value.replace(/\/+$/, '')),
  auth_profile: z.literal('bearer'),
  usage: z.object({
    response_usage: z.enum(['provider_reported_optional', 'unavailable']),
  }).strict(),
}).strict();

export type ModelRerankingRoute = z.infer<typeof ModelRerankingRouteSchema>;
