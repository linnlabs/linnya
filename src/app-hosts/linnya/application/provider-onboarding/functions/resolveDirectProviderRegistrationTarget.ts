import type { ProviderImageModelDefinition, ProviderModelDefinition } from '@linnya/provider-catalog';
import {
  resolveProviderOnboardingImageRuntimeBinding,
  resolveProviderOnboardingModelRuntimeBinding,
  type ProviderOnboardingRuntimeBinding,
  type ResolvedProviderOnboardingImageRuntimeBinding,
  type ResolvedProviderOnboardingModelRuntimeBinding,
} from 'src/app-hosts/linnya/adapters/inference';
import { ProviderOnboardingError } from '../definitions/providerOnboardingError';

/** 一次注册只针对一种用途：对话模型与生图模型在目录里分列，route 与 ModelConfig 形状都不同。 */
export type DirectProviderRegistrationTarget =
  | {
      readonly kind: 'language';
      readonly model: ProviderModelDefinition;
      readonly binding: ResolvedProviderOnboardingModelRuntimeBinding;
    }
  | {
      readonly kind: 'image';
      readonly model: ProviderImageModelDefinition;
      readonly binding: ResolvedProviderOnboardingImageRuntimeBinding;
    };

export function resolveDirectProviderRegistrationTarget(
  binding: ProviderOnboardingRuntimeBinding,
  model:
    | { readonly kind: 'language'; readonly model: ProviderModelDefinition }
    | { readonly kind: 'image'; readonly model: ProviderImageModelDefinition }
): DirectProviderRegistrationTarget {
  if (model.kind === 'language') {
    return {
      kind: 'language',
      model: model.model,
      binding: resolveProviderOnboardingModelRuntimeBinding(binding, model.model.id),
    };
  }
  const imageBinding = resolveProviderOnboardingImageRuntimeBinding(binding);
  if (!imageBinding) {
    // 公开目录与运行绑定同代生成并校验过一致性，走到这里说明两者被分别替换过。
    throw new ProviderOnboardingError(
      'provider_onboarding.runtime_binding_missing',
      '该 Provider 的生图尚未通过运行时准入',
      500
    );
  }
  return { kind: 'image', model: model.model, binding: imageBinding };
}
