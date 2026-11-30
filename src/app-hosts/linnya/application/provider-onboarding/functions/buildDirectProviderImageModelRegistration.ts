import {
  buildModelImageGenerationRoute,
  IMAGE_GENERATION_ROUTE_PROFILE_CONSTRAINTS,
} from '@app/schemas/model-inference';
import type { CredentialReference, InferenceEndpointView, ModelConfig } from 'src/domains/model-catalog';
import type { ProviderImageModelDefinition } from '@linnya/provider-catalog';
import type { ResolvedProviderOnboardingImageRuntimeBinding } from 'src/app-hosts/linnya/adapters/inference';
import type { DirectProviderModelRegistrationPlan } from './buildDirectProviderModelRegistration';

export interface BuildDirectProviderImageModelRegistrationInput {
  readonly modelId: string;
  readonly endpointResourceId: string;
  readonly imageModel: ProviderImageModelDefinition;
  readonly binding: ResolvedProviderOnboardingImageRuntimeBinding;
  readonly displayName?: string;
  readonly credentialSecret?: string;
  readonly credentialReference?: CredentialReference;
  readonly reusableEndpoint?: InferenceEndpointView;
}

/**
 * 正式 Provider 的生图模型注册计划。与对话模型共用同一 credential boundary，
 * 但 route profile 不同，所以按 route 单独建（或复用）一个 endpoint。
 * 尺寸/宽高比约束来自 route profile 的协议事实，不按模型维护。
 */
export function buildDirectProviderImageModelRegistration(
  input: BuildDirectProviderImageModelRegistrationInput
): DirectProviderModelRegistrationPlan {
  const endpointId =
    input.reusableEndpoint?.endpoint_id ?? `${input.binding.endpoint_id}:${input.endpointResourceId}`;
  const constraints = IMAGE_GENERATION_ROUTE_PROFILE_CONSTRAINTS[input.binding.route_profile_id];
  const model: ModelConfig = {
    id: input.modelId,
    model_name: input.imageModel.id,
    catalog_source: 'user',
    capabilities: ['image_generation'],
    ui_visibility: [],
    display_name: input.displayName ?? input.imageModel.display_name,
    description: '用户通过正式 Provider 添加的生图模型',
    billing_mode: 'byok',
    image_generation_route: buildModelImageGenerationRoute({
      profile_id: input.binding.route_profile_id,
      endpoint_id: endpointId,
      endpoint_model_id: input.imageModel.id,
      base_url: input.binding.base_url,
    }),
    image_generation:
      'allowed_sizes' in constraints
        ? { allowed_sizes: [...constraints.allowed_sizes] }
        : { allowed_aspect_ratios: [...constraints.allowed_aspect_ratios] },
  };

  return {
    model,
    inferenceEndpoint: input.reusableEndpoint
      ? {
          kind: 'existing',
          inference_endpoint_id: input.reusableEndpoint.id,
          credential_secret: input.credentialSecret,
        }
      : {
          kind: 'create',
          endpoint: {
            id: input.endpointResourceId,
            route_profile_id: input.binding.route_profile_id,
            endpoint_id: endpointId,
            base_url: input.binding.base_url,
            auth_profile: input.binding.auth_profile,
            credential_reference: input.credentialReference,
            credential_secret: input.credentialSecret,
          },
        },
  };
}
