import { z } from 'zod';
import { NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

const PositiveSafeIntegerSchema = PositiveIntegerSchema.safe();

export const ProviderModelDefinitionSchema = z
  .object({
    id: TrimmedStringSchema,
    display_name: TrimmedStringSchema,
    release_status: z.enum(['active', 'preview']),
    context_window_tokens: PositiveSafeIntegerSchema,
    max_input_tokens: PositiveSafeIntegerSchema,
    max_output_tokens: PositiveSafeIntegerSchema,
    capabilities: z
      .object({ image_input: z.boolean(), tool_call: z.boolean(), reasoning: z.boolean() })
      .strict(),
    family: TrimmedStringSchema.optional(),
    release_date: TrimmedStringSchema.optional(),
  })
  .strict()
  .superRefine((model, context) => {
    if (model.max_input_tokens > model.context_window_tokens) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'max_input_tokens 不能超过 context_window_tokens',
      });
    }
  });

/**
 * 正式 Provider 的生图模型。只记选型需要的身份与发布状态：生图模型没有对话意义上的上下文窗口，
 * 尺寸/宽高比、参考图等调用能力属于 Host 的 route 与官方 SDK 声明，不进公开目录。
 */
export const ProviderImageModelDefinitionSchema = z
  .object({
    id: TrimmedStringSchema,
    display_name: TrimmedStringSchema,
    release_status: z.enum(['active', 'preview']),
    family: TrimmedStringSchema.optional(),
    release_date: TrimmedStringSchema.optional(),
  })
  .strict();

export const ProviderSetupFieldSchema = z.discriminatedUnion('kind', [
  z
    .object({
      id: z.literal('api_key'),
      kind: z.literal('secret'),
      required: z.literal(true),
      label: TrimmedStringSchema,
    })
    .strict(),
  z
    .object({
      id: z.literal('service_url'),
      kind: z.literal('url'),
      required: z.literal(true),
      label: TrimmedStringSchema,
      default_value: z.string().url(),
    })
    .strict(),
  z
    .object({
      id: z.literal('authorization'),
      kind: z.literal('oauth'),
      required: z.literal(true),
      label: TrimmedStringSchema,
    })
    .strict(),
]);

export const ProviderConnectionDefinitionSchema = z
  .object({
    id: TrimmedStringSchema,
    display_name: TrimmedStringSchema,
    description: TrimmedStringSchema.optional(),
    badge: TrimmedStringSchema.optional(),
    setup_help_url: z.string().url().optional(),
    kind: z.enum(['direct', 'local_runtime']),
    release_status: z.enum(['stable', 'preview', 'hidden']),
    setup_fields: z.array(ProviderSetupFieldSchema),
    model_discovery: z.enum(['bundled', 'account_catalog', 'local_runtime']),
    models: z.array(ProviderModelDefinitionSchema),
    /** 与对话模型分列：同一模型只属于一种用途，生图模型不出现在 `models` 里。 */
    image_models: z.array(ProviderImageModelDefinitionSchema).min(1).optional(),
  })
  .strict();

export const ProviderDefinitionSchema = z
  .object({
    id: TrimmedStringSchema,
    display_name: TrimmedStringSchema,
    connections: z.array(ProviderConnectionDefinitionSchema).min(1),
  })
  .strict();

export const ProviderCatalogGenerationSchema = z
  .object({
    id: TrimmedStringSchema,
    source_url: z.string().url(),
    source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    synced_at: z.string().datetime(),
    policy_version: PositiveSafeIntegerSchema,
  })
  .strict();

export const ProviderCatalogSnapshotSchema = z
  .object({
    schema_version: z.literal(2),
    generation: ProviderCatalogGenerationSchema,
    providers: z.array(ProviderDefinitionSchema),
  })
  .strict();

export const ProviderCatalogListResponseSchema = z
  .object({
    generation: ProviderCatalogGenerationSchema,
    providers: z.array(ProviderDefinitionSchema),
    total: NonNegativeIntegerSchema.safe(),
  })
  .strict()
  .superRefine((response, context) => {
    if (response.total !== response.providers.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'total 必须等于 providers.length',
      });
    }
  });

export const ProviderCatalogGetResponseSchema = z
  .object({
    generation: ProviderCatalogGenerationSchema,
    provider: ProviderDefinitionSchema,
  })
  .strict();

export type ProviderModelDefinition = z.infer<typeof ProviderModelDefinitionSchema>;
export type ProviderImageModelDefinition = z.infer<typeof ProviderImageModelDefinitionSchema>;
export type ProviderModelCapabilities = ProviderModelDefinition['capabilities'];
export type ProviderModelReleaseStatus = ProviderModelDefinition['release_status'];
export type ProviderSetupField = z.infer<typeof ProviderSetupFieldSchema>;
export type ProviderConnectionDefinition = z.infer<typeof ProviderConnectionDefinitionSchema>;
export type ProviderDefinition = z.infer<typeof ProviderDefinitionSchema>;
export type ProviderConnectionKind = ProviderConnectionDefinition['kind'];
export type ProviderConnectionReleaseStatus = ProviderConnectionDefinition['release_status'];
export type ProviderModelDiscoveryKind = ProviderConnectionDefinition['model_discovery'];
/** @deprecated 新代码使用 ProviderConnectionKind；保留类型别名避免无关 domain 重命名。 */
export type ProviderKind = ProviderConnectionKind;
/** @deprecated 新代码使用 ProviderConnectionReleaseStatus。 */
export type ProviderReleaseStatus = ProviderConnectionReleaseStatus;
export type ProviderCatalogGeneration = z.infer<typeof ProviderCatalogGenerationSchema>;
export type ProviderCatalogSnapshot = z.infer<typeof ProviderCatalogSnapshotSchema>;
export type ProviderCatalogListResponse = z.infer<typeof ProviderCatalogListResponseSchema>;
export type ProviderCatalogGetResponse = z.infer<typeof ProviderCatalogGetResponseSchema>;

export interface LegacyProviderConnectionIdentity {
  readonly provider_definition_id: string;
  readonly provider_connection_definition_id: string;
}

/**
 * Provider Catalog v1 的一级产品 ID 到 v2 品牌/connection 的一次性迁移合同。
 * 未发生品牌归并的旧 ID 保持同名 connection，禁止根据 URL、Key 或模型名猜测。
 */
export function projectLegacyProviderConnectionIdentity(
  legacyProviderDefinitionId: string
): LegacyProviderConnectionIdentity {
  switch (legacyProviderDefinitionId) {
    case 'openai':
      return {
        provider_definition_id: 'openai',
        provider_connection_definition_id: 'openai-api',
      };
    case 'chatgpt':
      return {
        provider_definition_id: 'openai',
        provider_connection_definition_id: 'openai-chatgpt-subscription',
      };
    case 'moonshot':
      return {
        provider_definition_id: 'moonshot',
        provider_connection_definition_id: 'moonshot-api-global',
      };
    case 'zai':
      return {
        provider_definition_id: 'zai',
        provider_connection_definition_id: 'zai-api-global',
      };
    default:
      return {
        provider_definition_id: legacyProviderDefinitionId,
        provider_connection_definition_id: legacyProviderDefinitionId,
      };
  }
}
