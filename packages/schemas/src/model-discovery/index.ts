import { z } from 'zod';
import { PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';
import { CustomApiFormatSchema, normalizeCustomApiBaseUrl } from '../custom-api-onboarding';

const PositiveSafeIntegerSchema = PositiveIntegerSchema.safe();

export const ModelDiscoveryRequestSchema = z
  .object({
    api_format: CustomApiFormatSchema,
    base_url: TrimmedStringSchema,
    api_key: TrimmedStringSchema.optional(),
  })
  .strict()
  .transform((data, context) => {
    const baseUrl = normalizeCustomApiBaseUrl(data.api_format, data.base_url);
    if (!baseUrl) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['base_url'],
        message: '必须是 HTTP 或 HTTPS API 地址',
      });
      return z.NEVER;
    }
    return { ...data, base_url: baseUrl };
  });

export type ModelDiscoveryRequest = z.infer<typeof ModelDiscoveryRequestSchema>;

export const DiscoveredModelSchema = z
  .object({
    id: TrimmedStringSchema,
    name: TrimmedStringSchema,
    context_window_tokens: PositiveSafeIntegerSchema,
    max_output_tokens: PositiveSafeIntegerSchema,
    supports_image_input: z.boolean(),
    confidence: z.enum(['reported', 'inferred', 'fallback']),
  })
  .strict();

export type DiscoveredModel = z.infer<typeof DiscoveredModelSchema>;

export const ModelDiscoveryResponseSchema = z
  .object({
    models: z.array(DiscoveredModelSchema),
  })
  .strict();

export type ModelDiscoveryResponse = z.infer<typeof ModelDiscoveryResponseSchema>;

export const MODEL_DISCOVERY_ERROR_CODES = [
  'model_catalog.user_configuration_unavailable',
  'model_discovery.invalid_request',
  'model_discovery.network_error',
  'model_discovery.auth_failed',
  'model_discovery.unsupported_protocol',
  'model_discovery.failed',
] as const;

export type ModelDiscoveryErrorCode = (typeof MODEL_DISCOVERY_ERROR_CODES)[number];

export const ModelDiscoveryErrorResponseSchema = z
  .object({
    code: z.enum(MODEL_DISCOVERY_ERROR_CODES),
    message: TrimmedStringSchema,
  })
  .strict();

export type ModelDiscoveryErrorResponse = z.infer<typeof ModelDiscoveryErrorResponseSchema>;
