import type { UserModelRegistration } from 'src/domains/model-catalog';
import {
  bindRegistrationEndpoint,
  buildRegisteredChatModel,
  type EndpointRegistration,
} from '../../model-onboarding';
import type { ProviderModelDefinition } from '@linnya/provider-catalog';
import type { ResolvedProviderOnboardingModelRuntimeBinding } from 'src/app-hosts/linnya/adapters/inference';

export interface BuildDirectProviderModelRegistrationInput extends EndpointRegistration {
  readonly modelId: string;
  readonly providerModel: ProviderModelDefinition;
  readonly binding: ResolvedProviderOnboardingModelRuntimeBinding;
  readonly displayName?: string;
}

/** 把已准入的 Provider/模型资料投影为 Model Catalog 的原子注册计划。 */
export function buildDirectProviderModelRegistration(
  input: BuildDirectProviderModelRegistrationInput
): UserModelRegistration {
  const { endpointId, endpoint } = bindRegistrationEndpoint(input);
  const { providerModel } = input;
  return {
    model: buildRegisteredChatModel({
      modelId: input.modelId,
      modelName: providerModel.id,
      displayName: input.displayName ?? providerModel.display_name,
      description: '用户通过正式 Provider 添加的模型',
      endpointId,
      binding: input.binding,
      limits: providerModel,
      supportsImageInput: providerModel.capabilities.image_input,
      toolReplay: 'optional',
    }),
    endpoint,
  };
}
