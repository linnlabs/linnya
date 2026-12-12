import {
  buildModelInferenceRoute,
  projectLanguageInferenceImageInputSupport,
  type BuildModelInferenceRouteInput,
  type LanguageInferenceImageInputPolicy,
} from '@app/schemas/model-inference';
import type { ModelConfig } from 'src/domains/model-catalog';

/** 新建与刷新共用同一份模型能力投影。协议允许图片并不代表当前模型具备图片能力。 */
export function buildRegisteredChatModel(input: {
  modelId: string;
  modelName: string;
  displayName: string;
  description: string;
  customProviderName?: string;
  binding: {
    route_profile_id: BuildModelInferenceRouteInput['profile_id'];
    auth_profile: BuildModelInferenceRouteInput['auth_profile'];
    base_url: string;
    input_policy?: LanguageInferenceImageInputPolicy;
  };
  endpointId: string;
  limits: Pick<BuildModelInferenceRouteInput, 'context_window_tokens' | 'max_output_tokens'>;
  supportsImageInput: boolean;
  toolReplay: 'optional' | 'unavailable';
}) {
  const { binding, supportsImageInput } = input;
  const route = buildModelInferenceRoute({
    profile_id: binding.route_profile_id,
    endpoint_id: input.endpointId,
    endpoint_model_id: input.modelName,
    base_url: binding.base_url,
    auth_profile: binding.auth_profile,
    context_window_tokens: input.limits.context_window_tokens,
    max_output_tokens: input.limits.max_output_tokens,
    input_support: projectLanguageInferenceImageInputSupport(
      binding.route_profile_id,
      supportsImageInput,
      binding.input_policy
    ),
    usage: { response_usage: 'provider_reported_optional' },
    continuation: { tool_replay: input.toolReplay },
  });
  return {
    id: input.modelId,
    model_name: input.modelName,
    catalog_source: 'user',
    capabilities: supportsImageInput ? ['chat', 'image_input'] : ['chat'],
    ui_visibility: [],
    display_name: input.displayName,
    description: input.description,
    billing_mode: 'byok',
    ...(input.customProviderName !== undefined
      ? { custom_provider_name: input.customProviderName }
      : {}),
    inference_route: route,
  } satisfies ModelConfig;
}
