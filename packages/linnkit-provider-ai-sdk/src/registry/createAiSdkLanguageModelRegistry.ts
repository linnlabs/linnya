import type {
  AiSdkLanguageModelFactoryInput,
  AiSdkLanguageModelRegistry,
} from '../definitions/aiSdkInferenceSurface';
import { FACTORY_ENTRIES } from '../providers/factoryRegistry';

const FACTORIES_BY_CAPABILITY = new Map(
  FACTORY_ENTRIES.map(entry => [entry.capability_id, entry] as const)
);

export function createAiSdkLanguageModelRegistry(
  fetch?: AiSdkLanguageModelFactoryInput['fetch'],
  /** 只有 Host 能保证整个调用期间图片视图不可变且不被转移，才允许重读原图。 */
  options?: { readonly immutable_image_bytes: true },
): AiSdkLanguageModelRegistry {
  return {
    entries: FACTORY_ENTRIES,
    resolveModelReasoning(input) {
      return FACTORIES_BY_CAPABILITY.get(input.capability_id)?.resolveModelReasoning?.(
        input.endpoint_model_id
      );
    },
    async languageModel(input) {
      const attemptInput = { ...input, ...(fetch ? { fetch } : {}) };
      const entry = FACTORIES_BY_CAPABILITY.get(attemptInput.capability_id);
      if (!entry) {
        throw new Error(
          `[AiSdkInference] 未注册 Provider package factory: ${attemptInput.capability_id}`
        );
      }
      if (entry.surface !== attemptInput.surface) {
        throw new Error(
          `[AiSdkInference] ${entry.capability_id} capability 与 ${attemptInput.surface} surface 不一致。`
        );
      }
      const authProfile = attemptInput.credential?.profile ?? 'none';
      if (!entry.auth_profiles.includes(authProfile)) {
        throw new Error(
          `[AiSdkInference] ${entry.capability_id} capability 不接受 ${authProfile} 凭据。`
        );
      }
      // 准入失败不能初始化模型或图片传输依赖。
      const { createImageRequestTransport } = await import('../providers/createImageRequestTransport');
      return createImageRequestTransport(entry, attemptInput, options?.immutable_image_bytes === true);
    },
  };
}
