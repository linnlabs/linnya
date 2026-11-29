import { generateImage } from 'ai';
import type { ImageGenerationRequest, ImageGenerationResult } from 'src/domains/image-generation';
import { toAiSdkAspectRatio, toAiSdkPixelSize } from 'src/domains/image-generation';
import {
  createAiSdkImageModel,
  type ResolvedAiSdkImageGenerationRoute,
} from '../registry/createAiSdkImageModel';

export type { ResolvedAiSdkImageGenerationRoute } from '../registry/createAiSdkImageModel';

export interface AiSdkImageGenerationDependencies {
  readonly fetch?: typeof globalThis.fetch;
}

export async function generateImageWithAiSdk(
  resolved: ResolvedAiSdkImageGenerationRoute,
  request: ImageGenerationRequest,
  dependencies: AiSdkImageGenerationDependencies = {}
): Promise<ImageGenerationResult> {
  const binding = createAiSdkImageModel(resolved, dependencies.fetch);
  const shape = request.shape;
  const pixelSize = shape.kind === 'size' ? toAiSdkPixelSize(shape.size) : undefined;
  const aspectRatio = shape.kind === 'aspect_ratio' ? toAiSdkAspectRatio(shape.aspectRatio) : undefined;
  const providerOptions = { ...binding.providerOptions };
  // `2K/4K` 是兼容接口的 Provider 正式枚举，不满足 AI SDK 通用 WxH 类型，只能经 provider options 传递。
  if (shape.kind === 'size' && !pixelSize && binding.compatibleOptionsKey) {
    providerOptions[binding.compatibleOptionsKey] = {
      ...providerOptions[binding.compatibleOptionsKey],
      size: shape.size,
    };
  }
  const references = request.referenceImages ?? [];
  const result = await generateImage({
    model: binding.model,
    // 参考图统一走 prompt.images；各家落到 multipart、JSON 引用还是 generateContent part 由 package 决定。
    prompt: references.length > 0
      ? { text: request.prompt, images: [...references] }
      : request.prompt,
    n: request.count,
    ...(binding.maxImagesPerCall !== undefined ? { maxImagesPerCall: binding.maxImagesPerCall } : {}),
    ...(pixelSize ? { size: pixelSize } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
    maxRetries: 0,
    abortSignal: request.signal,
  });
  return {
    model: resolved.route.endpoint_model_id,
    images: result.images.map(image => ({ bytes: image.uint8Array })),
  };
}
