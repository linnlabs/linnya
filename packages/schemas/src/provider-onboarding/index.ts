import { z } from 'zod';
import { TrimmedStringSchema } from '../scalar-schemas';

export const PROVIDER_ONBOARDING_ERROR_CODES = [
  'model_catalog.user_configuration_unavailable',
  'provider_onboarding.invalid_command',
  'provider_onboarding.catalog_generation_mismatch',
  'provider_onboarding.provider_not_found',
  'provider_onboarding.provider_not_supported',
  'provider_onboarding.model_not_found',
  'provider_onboarding.runtime_binding_missing',
  'provider_onboarding.configuration_invalid',
  'provider_onboarding.model_already_registered',
  'provider_onboarding.credential_required',
  'provider_onboarding.authorization_required',
  'provider_onboarding.registration_failed',
  'provider_onboarding.credential_replacement_failed',
] as const;

/** Renderer 提交正式 Provider 模型时唯一允许的公开 command。 */
export const DirectProviderModelRegistrationCommandSchema = z
  .object({
    provider_connection_definition_id: TrimmedStringSchema,
    provider_model_id: TrimmedStringSchema,
    api_key: TrimmedStringSchema.optional(),
    display_name: TrimmedStringSchema.optional(),
  })
  .strict();

export const DirectProviderModelRegistrationResponseSchema = z
  .object({
    model_id: TrimmedStringSchema,
    provider_definition_id: TrimmedStringSchema,
    provider_connection_definition_id: TrimmedStringSchema,
    provider_model_id: TrimmedStringSchema,
  })
  .strict();

/** Renderer 首次连接直连 Provider 时只提交连接身份和密钥。 */
export const DirectProviderConnectionOnboardingCommandSchema = z
  .object({
    provider_connection_definition_id: TrimmedStringSchema,
    api_key: TrimmedStringSchema,
  })
  .strict();

export const DirectProviderConnectionOnboardingResponseSchema = z
  .object({
    provider_definition_id: TrimmedStringSchema,
    provider_connection_definition_id: TrimmedStringSchema,
    model_ids: z.array(TrimmedStringSchema).min(1),
  })
  .strict();

/** 已连接的 API-Key Provider 更换密钥时只提交连接身份和新 Key；URL 与协议仍由 Host 目录决定。 */
export const DirectProviderCredentialReplacementCommandSchema = z
  .object({
    provider_connection_definition_id: TrimmedStringSchema,
    api_key: TrimmedStringSchema,
  })
  .strict();

export const ProviderOnboardingErrorResponseSchema = z
  .object({
    code: z.enum(PROVIDER_ONBOARDING_ERROR_CODES),
    message: TrimmedStringSchema,
  })
  .strict();

export type DirectProviderModelRegistrationCommand = z.infer<
  typeof DirectProviderModelRegistrationCommandSchema
>;
export type DirectProviderModelRegistrationResponse = z.infer<
  typeof DirectProviderModelRegistrationResponseSchema
>;
export type DirectProviderConnectionOnboardingCommand = z.infer<
  typeof DirectProviderConnectionOnboardingCommandSchema
>;
export type DirectProviderConnectionOnboardingResponse = z.infer<
  typeof DirectProviderConnectionOnboardingResponseSchema
>;
export type DirectProviderCredentialReplacementCommand = z.infer<
  typeof DirectProviderCredentialReplacementCommandSchema
>;
export type ProviderOnboardingErrorCode = (typeof PROVIDER_ONBOARDING_ERROR_CODES)[number];
export type ProviderOnboardingErrorResponse = z.infer<typeof ProviderOnboardingErrorResponseSchema>;
