import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ImageModelV4, SharedV4ProviderOptions } from '@ai-sdk/provider';
import { createXai } from '@ai-sdk/xai';
import {
  IMAGE_GENERATION_CAPABILITY_IDS,
  type ModelImageGenerationRoute,
} from '@app/schemas/model-inference';

export interface ResolvedAiSdkImageGenerationRoute {
  readonly route: ModelImageGenerationRoute;
  readonly apiKey?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface AiSdkImageModelBinding {
  readonly model: ImageModelV4;
  /** 只有通用兼容接口需要：上游 SDK 默认要 URL，Linnya 必须拿字节。 */
  readonly providerOptions: SharedV4ProviderOptions;
  /** 兼容接口按目录声明单次张数；正式 package 由模型自己声明，这里不覆盖。 */
  readonly maxImagesPerCall?: number;
  /** compatible codec 读取 providerOptions 的键，原生 `2K/4K` 尺寸也写在这里。 */
  readonly compatibleOptionsKey?: string;
}

/**
 * capability_id 到官方 AI SDK Provider package 的唯一对照表，与语言侧
 * `@linnlabs/linnkit-provider-ai-sdk` 的 factory registry 同一写法。
 * 各家请求格式（multipart / JSON / generateContent）、参考图字段与单次张数都由上游 package 维护；
 * 新增 Provider 只在这里加一项，不在调用链上写厂商分支。
 */
export function createAiSdkImageModel(
  resolved: ResolvedAiSdkImageGenerationRoute,
  fetch?: typeof globalThis.fetch,
): AiSdkImageModelBinding {
  const { route } = resolved;
  const connection = {
    baseURL: route.base_url,
    ...(resolved.apiKey !== undefined ? { apiKey: resolved.apiKey } : {}),
    ...(resolved.headers ? { headers: { ...resolved.headers } } : {}),
    ...(fetch ? { fetch } : {}),
  };
  switch (route.capability_id) {
    case IMAGE_GENERATION_CAPABILITY_IDS.OPENAI_COMPATIBLE: {
      const provider = createOpenAICompatible({ name: route.endpoint_id, ...connection });
      const compatibleOptionsKey = route.endpoint_id
        .split('.')[0]
        .trim()
        .replace(/[_-]([a-z])/g, (_, letter: string) => letter.toUpperCase());
      return {
        model: provider.imageModel(route.endpoint_model_id),
        providerOptions: { [compatibleOptionsKey]: { response_format: route.response_format } },
        maxImagesPerCall: route.max_images_per_call,
        compatibleOptionsKey,
      };
    }
    case IMAGE_GENERATION_CAPABILITY_IDS.OPENAI:
      return { model: createOpenAI(connection).image(route.endpoint_model_id), providerOptions: {} };
    case IMAGE_GENERATION_CAPABILITY_IDS.GOOGLE:
      return {
        model: createGoogleGenerativeAI(connection).image(route.endpoint_model_id),
        providerOptions: {},
      };
    case IMAGE_GENERATION_CAPABILITY_IDS.XAI:
      return { model: createXai(connection).image(route.endpoint_model_id), providerOptions: {} };
  }
}

/**
 * 参考图能力取自上游 package 的模型声明；AI SDK 约定只有 `true` 算确认支持，`undefined` 是没声明。
 * 构造模型对象不发请求、不读凭据，所以工具 schema 生成时可以同步调用。
 */
export function describeAiSdkImageModel(route: ModelImageGenerationRoute): {
  readonly referenceImages: boolean;
} {
  const { model } = createAiSdkImageModel({ route });
  return { referenceImages: model.supportsFileInputs === true };
}
