import type { LanguageModelV4 } from '@ai-sdk/provider';
import adapterPackage from '../../package.json' with { type: 'json' };
import {
  AI_SDK_INFERENCE_CAPABILITY_IDS as ids,
  type AiSdkInferenceCapabilityId,
} from '../definitions/aiSdkCapabilityIds';
import type {
  AiSdkLanguageModelFactoryEntry,
  AiSdkLanguageModelFactoryInput,
} from '../definitions/aiSdkInferenceSurface';
import { requireAiSdkLanguageModelCredential } from '../functions/requireAiSdkLanguageModelCredential';
import { resolveAnthropicModelReasoning } from './anthropic/resolveAnthropicModelReasoning';

type StandardOptions = Pick<AiSdkLanguageModelFactoryInput, 'headers' | 'fetch'> & {
  baseURL: string;
  apiKey: string;
};

type FactorySpec = Omit<AiSdkLanguageModelFactoryEntry, 'capability_id' | 'createLanguageModel'> &
  (
    | Pick<AiSdkLanguageModelFactoryEntry, 'createLanguageModel'>
    | {
        model(options: StandardOptions, modelId: string): Promise<LanguageModelV4>;
      }
  );

function createStandardLanguageModelFactories<Id extends AiSdkInferenceCapabilityId>(
  spec: Record<Id, FactorySpec>
): readonly AiSdkLanguageModelFactoryEntry[] {
  const entries: AiSdkLanguageModelFactoryEntry[] = [];
  for (const capability_id in spec) {
    const factory = spec[capability_id];
    // 兼容协议允许匿名访问，Anthropic 区分 API Key 与 Bearer，不能套用单一密钥映射。
    if ('createLanguageModel' in factory) {
      entries.push({ capability_id, ...factory });
      continue;
    }
    const { model, ...metadata } = factory;
    entries.push({
      capability_id,
      ...metadata,
      async createLanguageModel(input) {
        // 凭据、代理头和 fetch 只在本次调用内有效，不能缓存 SDK 实例。
        return model(
          {
            baseURL: input.base_url,
            apiKey: requireAiSdkLanguageModelCredential(input).secret,
            ...(input.headers ? { headers: input.headers } : {}),
            ...(input.fetch ? { fetch: input.fetch } : {}),
          },
          input.endpoint_model_id
        );
      },
    });
  }
  return Object.freeze(entries);
}

export const FACTORY_ENTRIES = createStandardLanguageModelFactories<AiSdkInferenceCapabilityId>({
  [ids.OPENAI_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/openai',
    package_version: adapterPackage.dependencies['@ai-sdk/openai'],
    async model(options, modelId) {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return createOpenAI(options).chat(modelId);
    },
  },
  [ids.OPENAI_RESPONSES]: {
    surface: 'openai_responses',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/openai',
    package_version: adapterPackage.dependencies['@ai-sdk/openai'],
    async model(options, modelId) {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return createOpenAI(options).responses(modelId);
    },
  },
  [ids.OPENAI_COMPATIBLE_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['none', 'bearer'],
    package_name: '@ai-sdk/openai-compatible',
    package_version: adapterPackage.dependencies['@ai-sdk/openai-compatible'],
    async createLanguageModel(input) {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
      const provider = createOpenAICompatible({
        name: input.endpoint_id,
        baseURL: input.base_url,
        includeUsage: true,
        ...(input.tool_result_image ? { supportsMultiPartToolContent: true } : {}),
        ...(input.credential ? { apiKey: input.credential.secret } : {}),
        ...(input.headers ? { headers: input.headers } : {}),
        ...(input.fetch ? { fetch: input.fetch } : {}),
      });
      return provider.languageModel(input.endpoint_model_id);
    },
  },
  [ids.ANTHROPIC_MESSAGES]: {
    surface: 'anthropic_messages',
    auth_profiles: ['api_key', 'bearer'],
    package_name: '@ai-sdk/anthropic',
    package_version: adapterPackage.dependencies['@ai-sdk/anthropic'],
    resolveModelReasoning: resolveAnthropicModelReasoning,
    async createLanguageModel(input) {
      const credential = requireAiSdkLanguageModelCredential(input);
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const provider = createAnthropic({
        baseURL: input.base_url,
        ...(input.headers ? { headers: input.headers } : {}),
        ...(credential.profile === 'api_key'
          ? { apiKey: credential.secret }
          : { authToken: credential.secret }),
        ...(input.fetch ? { fetch: input.fetch } : {}),
      });
      return provider.messages(input.endpoint_model_id);
    },
  },
  [ids.GOOGLE_GENERATIVE_AI]: {
    surface: 'google_generative_ai',
    auth_profiles: ['api_key'],
    package_name: '@ai-sdk/google',
    package_version: adapterPackage.dependencies['@ai-sdk/google'],
    async model(options, modelId) {
      const { createGoogle } = await import('@ai-sdk/google');
      return createGoogle(options).languageModel(modelId);
    },
  },
  [ids.DEEPSEEK_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/deepseek',
    package_version: adapterPackage.dependencies['@ai-sdk/deepseek'],
    async model(options, modelId) {
      const { createDeepSeek } = await import('@ai-sdk/deepseek');
      return createDeepSeek(options).chat(modelId);
    },
  },
  [ids.MINIMAX_CHAT]: {
    surface: 'anthropic_messages',
    auth_profiles: ['api_key'],
    package_name: '@ai-sdk/minimax',
    package_version: adapterPackage.dependencies['@ai-sdk/minimax'],
    async model(options, modelId) {
      const { createMiniMax } = await import('@ai-sdk/minimax');
      return createMiniMax(options).chat(modelId);
    },
  },
  [ids.MOONSHOT_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/moonshotai',
    package_version: adapterPackage.dependencies['@ai-sdk/moonshotai'],
    async model(options, modelId) {
      const { createMoonshotAI } = await import('@ai-sdk/moonshotai');
      return createMoonshotAI(options).chatModel(modelId);
    },
  },
  [ids.ALIBABA_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/alibaba',
    package_version: adapterPackage.dependencies['@ai-sdk/alibaba'],
    async model(options, modelId) {
      const { createAlibaba } = await import('@ai-sdk/alibaba');
      return createAlibaba({ ...options, includeUsage: true }).chatModel(modelId);
    },
  },
  [ids.MISTRAL_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/mistral',
    package_version: adapterPackage.dependencies['@ai-sdk/mistral'],
    async model(options, modelId) {
      const { createMistral } = await import('@ai-sdk/mistral');
      return createMistral(options).chat(modelId);
    },
  },
  [ids.XAI_RESPONSES]: {
    surface: 'openai_responses',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/xai',
    package_version: adapterPackage.dependencies['@ai-sdk/xai'],
    async model(options, modelId) {
      const { createXai } = await import('@ai-sdk/xai');
      return createXai(options).responses(modelId);
    },
  },
  [ids.GROQ_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/groq',
    package_version: adapterPackage.dependencies['@ai-sdk/groq'],
    async model(options, modelId) {
      const { createGroq } = await import('@ai-sdk/groq');
      return createGroq(options).languageModel(modelId);
    },
  },
  [ids.CEREBRAS_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/cerebras',
    package_version: adapterPackage.dependencies['@ai-sdk/cerebras'],
    async model(options, modelId) {
      const { createCerebras } = await import('@ai-sdk/cerebras');
      return createCerebras(options).chat(modelId);
    },
  },
  [ids.OPENROUTER_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@openrouter/ai-sdk-provider',
    package_version: adapterPackage.dependencies['@openrouter/ai-sdk-provider'],
    async model(options, modelId) {
      const { createOpenRouter } = await import('@openrouter/ai-sdk-provider');
      return createOpenRouter({ ...options, compatibility: 'strict' }).chat(modelId);
    },
  },
  [ids.FIREWORKS_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/fireworks',
    package_version: adapterPackage.dependencies['@ai-sdk/fireworks'],
    async model(options, modelId) {
      const { createFireworks } = await import('@ai-sdk/fireworks');
      return createFireworks(options).chatModel(modelId);
    },
  },
  [ids.TOGETHERAI_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/togetherai',
    package_version: adapterPackage.dependencies['@ai-sdk/togetherai'],
    async model(options, modelId) {
      const { createTogetherAI } = await import('@ai-sdk/togetherai');
      return createTogetherAI(options).chatModel(modelId);
    },
  },
  [ids.DEEPINFRA_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/deepinfra',
    package_version: adapterPackage.dependencies['@ai-sdk/deepinfra'],
    async model(options, modelId) {
      const { createDeepInfra } = await import('@ai-sdk/deepinfra');
      return createDeepInfra(options).chatModel(modelId);
    },
  },
  [ids.COHERE_CHAT]: {
    surface: 'cohere_chat',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/cohere',
    package_version: adapterPackage.dependencies['@ai-sdk/cohere'],
    async model(options, modelId) {
      const { createCohere } = await import('@ai-sdk/cohere');
      return createCohere(options).languageModel(modelId);
    },
  },
  [ids.ZAI_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/zai',
    package_version: adapterPackage.dependencies['@ai-sdk/zai'],
    async model(options, modelId) {
      const { createZai } = await import('@ai-sdk/zai');
      return createZai(options).chat(modelId);
    },
  },
  [ids.OLLAMA_CHAT]: {
    surface: 'ollama_chat',
    auth_profiles: ['bearer'],
    package_name: 'ai-sdk-ollama',
    package_version: adapterPackage.dependencies['ai-sdk-ollama'],
    async model(options, modelId) {
      const { createOllama } = await import('ai-sdk-ollama');
      return createOllama(options).chat(modelId, {
        // Linnkit 独占重试与 Agent 循环；Provider 不得在一次 attempt 内暗中追加请求。
        reliableToolCalling: false,
        reliableObjectGeneration: false,
      });
    },
  },
});
