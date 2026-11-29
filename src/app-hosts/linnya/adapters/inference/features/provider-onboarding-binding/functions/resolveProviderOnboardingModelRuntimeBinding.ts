import type {
  ProviderOnboardingRuntimeBinding,
  ResolvedProviderOnboardingImageRuntimeBinding,
  ResolvedProviderOnboardingModelRuntimeBinding,
} from '../definitions/providerOnboardingRuntimeBinding';

/** 只按私有 manifest 的显式模型覆盖解析 route，不读取模型名称或 URL 猜协议。 */
export function resolveProviderOnboardingModelRuntimeBinding(
  binding: ProviderOnboardingRuntimeBinding,
  providerModelId: string
): ResolvedProviderOnboardingModelRuntimeBinding {
  const modelBinding = binding.model_route_bindings?.find(
    candidate => candidate.model_id === providerModelId
  );
  return {
    provider_definition_id: binding.provider_definition_id,
    provider_connection_definition_id: binding.provider_connection_definition_id,
    endpoint_id: binding.endpoint_id,
    base_url: modelBinding?.base_url ?? binding.default_base_url,
    auth_profile: binding.auth_profile,
    route_profile_id: modelBinding?.route_profile_id ?? binding.default_route_profile_id,
    ...(modelBinding?.input_policy ? { input_policy: modelBinding.input_policy } : {}),
  };
}

/** connection 没声明生图 route 时返回 undefined：公开目录不会给它列生图模型。 */
export function resolveProviderOnboardingImageRuntimeBinding(
  binding: ProviderOnboardingRuntimeBinding
): ResolvedProviderOnboardingImageRuntimeBinding | undefined {
  if (!binding.image_generation_route_profile_id) return undefined;
  return {
    provider_definition_id: binding.provider_definition_id,
    provider_connection_definition_id: binding.provider_connection_definition_id,
    endpoint_id: binding.endpoint_id,
    base_url: binding.default_base_url,
    auth_profile: binding.auth_profile,
    route_profile_id: binding.image_generation_route_profile_id,
  };
}
