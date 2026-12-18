import {
  createOpenAICompatible,
  VERSION as OPENAI_COMPATIBLE_PACKAGE_VERSION,
} from '@ai-sdk/openai-compatible';
import type { LanguageModelV4 } from '@ai-sdk/provider';
import { createAlibaba, VERSION as ALIBABA_PACKAGE_VERSION } from '@ai-sdk/alibaba';
import { createAnthropic, VERSION as ANTHROPIC_PACKAGE_VERSION } from '@ai-sdk/anthropic';
import { createCerebras, VERSION as CEREBRAS_PACKAGE_VERSION } from '@ai-sdk/cerebras';
import { createCohere, VERSION as COHERE_PACKAGE_VERSION } from '@ai-sdk/cohere';
import { createDeepInfra, VERSION as DEEPINFRA_PACKAGE_VERSION } from '@ai-sdk/deepinfra';
import { createDeepSeek, VERSION as DEEPSEEK_PACKAGE_VERSION } from '@ai-sdk/deepseek';
import { createFireworks, VERSION as FIREWORKS_PACKAGE_VERSION } from '@ai-sdk/fireworks';
import { createGoogle, VERSION as GOOGLE_PACKAGE_VERSION } from '@ai-sdk/google';
import { createGroq, VERSION as GROQ_PACKAGE_VERSION } from '@ai-sdk/groq';
import { createMiniMax, VERSION as MINIMAX_PACKAGE_VERSION } from '@ai-sdk/minimax';
import { createMistral, VERSION as MISTRAL_PACKAGE_VERSION } from '@ai-sdk/mistral';
import { createMoonshotAI, VERSION as MOONSHOT_PACKAGE_VERSION } from '@ai-sdk/moonshotai';
import { createOllama } from 'ai-sdk-ollama';
import adapterPackage from '../../package.json' with { type: 'json' };
import { createOpenAI, VERSION as OPENAI_PACKAGE_VERSION } from '@ai-sdk/openai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import openRouterPackage from '@openrouter/ai-sdk-provider/package.json' with { type: 'json' };
import { createTogetherAI, VERSION as TOGETHERAI_PACKAGE_VERSION } from '@ai-sdk/togetherai';
import { createXai, VERSION as XAI_PACKAGE_VERSION } from '@ai-sdk/xai';
import { createZai, VERSION as ZAI_PACKAGE_VERSION } from '@ai-sdk/zai';
import {
  AI_SDK_INFERENCE_CAPABILITY_IDS as ids,
  type AiSdkInferenceCapabilityId,
} from '../definitions/aiSdkCapabilityIds';
import type {
  AiSdkLanguageModelFactoryEntry,
  AiSdkLanguageModelFactoryInput,
} from '../definitions/aiSdkInferenceSurface';
import { requireAiSdkLanguageModelCredential } from '../functions/requireAiSdkLanguageModelCredential';
import { createImageRequestTransport } from './createImageRequestTransport';
import { resolveAnthropicModelReasoning } from './anthropic/resolveAnthropicModelReasoning';

type StandardOptions = Pick<AiSdkLanguageModelFactoryInput, 'headers' | 'fetch'> & {
  baseURL: string;
  apiKey: string;
};

type FactorySpec = Omit<AiSdkLanguageModelFactoryEntry, 'capability_id' | 'createLanguageModel'> &
  (
    | Pick<AiSdkLanguageModelFactoryEntry, 'createLanguageModel'>
    | {
        model(options: StandardOptions, modelId: string): LanguageModelV4;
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
      createLanguageModel(input) {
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
    package_version: OPENAI_PACKAGE_VERSION,
    model: (options, modelId) => createOpenAI(options).chat(modelId),
  },
  [ids.OPENAI_RESPONSES]: {
    surface: 'openai_responses',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/openai',
    package_version: OPENAI_PACKAGE_VERSION,
    model: (options, modelId) => createOpenAI(options).responses(modelId),
  },
  [ids.OPENAI_COMPATIBLE_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['none', 'bearer'],
    package_name: '@ai-sdk/openai-compatible',
    package_version: OPENAI_COMPATIBLE_PACKAGE_VERSION,
    createLanguageModel(input) {
      const provider = createOpenAICompatible({
        name: input.endpoint_id,
        baseURL: input.base_url,
        includeUsage: true,
        ...(input.tool_result_image ? { supportsMultiPartToolContent: true } : {}),
        ...(input.credential ? { apiKey: input.credential.secret } : {}),
        ...(input.headers ? { headers: input.headers } : {}),
        ...createImageRequestTransport(input),
      });
      return provider.languageModel(input.endpoint_model_id);
    },
  },
  [ids.ANTHROPIC_MESSAGES]: {
    surface: 'anthropic_messages',
    auth_profiles: ['api_key', 'bearer'],
    package_name: '@ai-sdk/anthropic',
    package_version: ANTHROPIC_PACKAGE_VERSION,
    resolveModelReasoning: resolveAnthropicModelReasoning,
    createLanguageModel(input) {
      const credential = requireAiSdkLanguageModelCredential(input);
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
    package_version: GOOGLE_PACKAGE_VERSION,
    model: (options, modelId) => createGoogle(options).languageModel(modelId),
  },
  [ids.DEEPSEEK_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/deepseek',
    package_version: DEEPSEEK_PACKAGE_VERSION,
    model: (options, modelId) => createDeepSeek(options).chat(modelId),
  },
  [ids.MINIMAX_CHAT]: {
    surface: 'anthropic_messages',
    auth_profiles: ['api_key'],
    package_name: '@ai-sdk/minimax',
    package_version: MINIMAX_PACKAGE_VERSION,
    model: (options, modelId) => createMiniMax(options).chat(modelId),
  },
  [ids.MOONSHOT_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/moonshotai',
    package_version: MOONSHOT_PACKAGE_VERSION,
    model: (options, modelId) => createMoonshotAI(options).chatModel(modelId),
  },
  [ids.ALIBABA_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/alibaba',
    package_version: ALIBABA_PACKAGE_VERSION,
    model: (options, modelId) =>
      createAlibaba({ ...options, includeUsage: true }).chatModel(modelId),
  },
  [ids.MISTRAL_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/mistral',
    package_version: MISTRAL_PACKAGE_VERSION,
    model: (options, modelId) => createMistral(options).chat(modelId),
  },
  [ids.XAI_RESPONSES]: {
    surface: 'openai_responses',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/xai',
    package_version: XAI_PACKAGE_VERSION,
    model: (options, modelId) => createXai(options).responses(modelId),
  },
  [ids.GROQ_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/groq',
    package_version: GROQ_PACKAGE_VERSION,
    model: (options, modelId) => createGroq(options).languageModel(modelId),
  },
  [ids.CEREBRAS_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/cerebras',
    package_version: CEREBRAS_PACKAGE_VERSION,
    model: (options, modelId) => createCerebras(options).chat(modelId),
  },
  [ids.OPENROUTER_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@openrouter/ai-sdk-provider',
    package_version: openRouterPackage.version,
    model: (options, modelId) =>
      createOpenRouter({ ...options, compatibility: 'strict' }).chat(modelId),
  },
  [ids.FIREWORKS_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/fireworks',
    package_version: FIREWORKS_PACKAGE_VERSION,
    model: (options, modelId) => createFireworks(options).chatModel(modelId),
  },
  [ids.TOGETHERAI_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/togetherai',
    package_version: TOGETHERAI_PACKAGE_VERSION,
    model: (options, modelId) => createTogetherAI(options).chatModel(modelId),
  },
  [ids.DEEPINFRA_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/deepinfra',
    package_version: DEEPINFRA_PACKAGE_VERSION,
    model: (options, modelId) => createDeepInfra(options).chatModel(modelId),
  },
  [ids.COHERE_CHAT]: {
    surface: 'cohere_chat',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/cohere',
    package_version: COHERE_PACKAGE_VERSION,
    model: (options, modelId) => createCohere(options).languageModel(modelId),
  },
  [ids.ZAI_CHAT]: {
    surface: 'openai_chat_completions',
    auth_profiles: ['bearer'],
    package_name: '@ai-sdk/zai',
    package_version: ZAI_PACKAGE_VERSION,
    model: (options, modelId) => createZai(options).chat(modelId),
  },
  [ids.OLLAMA_CHAT]: {
    surface: 'ollama_chat',
    auth_profiles: ['bearer'],
    package_name: 'ai-sdk-ollama',
    package_version: adapterPackage.dependencies['ai-sdk-ollama'],
    model: (options, modelId) =>
      createOllama(options).chat(modelId, {
        // Linnkit 独占重试与 Agent 循环；Provider 不得在一次 attempt 内暗中追加请求。
        reliableToolCalling: false,
        reliableObjectGeneration: false,
      }),
  },
});
