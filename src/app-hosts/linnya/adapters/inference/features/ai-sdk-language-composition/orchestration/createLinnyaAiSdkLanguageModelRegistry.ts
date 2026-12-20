import {
  createAiSdkLanguageModelRegistry,
  type AiSdkLanguageModelFactoryInput,
  type AiSdkLanguageModelRegistry,
} from '@linnlabs/linnkit-provider-ai-sdk';
import { formalProviderRuntimeManifestRegistry } from '@linnya/provider-catalog/runtime-bindings';
import { assertFormalProviderRuntimeManifestCovered } from '../../../capabilities/ai-sdk/features/runtime-manifest-admission/functions/assertFormalProviderRuntimeManifestCovered';

/** Linnya 正式目录完整性属于 Host composition，不进入通用 Provider adapter package。 */
export function createLinnyaAiSdkLanguageModelRegistry(
  fetch?: AiSdkLanguageModelFactoryInput['fetch']
): AiSdkLanguageModelRegistry {
  // 已物化的资产是本次请求独占的只读快照，允许 Node 在 POST 重放时重读，不额外复制原图。
  const registry = createAiSdkLanguageModelRegistry(fetch, { immutable_image_bytes: true });
  assertFormalProviderRuntimeManifestCovered({
    bindings: formalProviderRuntimeManifestRegistry.bindings,
    factories: registry.entries,
  });
  return registry;
}
