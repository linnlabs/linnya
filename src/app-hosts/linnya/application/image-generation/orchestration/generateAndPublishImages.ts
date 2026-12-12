import { Buffer } from 'node:buffer';
import {
  publishGeneratedImage,
  type GeneratedImagePublicationPolicy,
  type SavedGeneratedImageInfo,
} from 'src/domains/assets/features/generated-image-publication';
import type { ImageGenerationPort, ImageGenerationShape } from 'src/domains/image-generation';
import { createImageGenerationPort } from '../../../adapters/image-generation';

interface GenerationInput {
  readonly modelId: string;
  readonly prompt: string;
  readonly shape: ImageGenerationShape;
  readonly count: number;
  readonly referenceImages?: readonly Uint8Array[];
  readonly signal?: AbortSignal;
}

export interface GenerateAndPublishImagesInput extends GenerationInput {
  readonly outputDir: string;
  readonly policy: GeneratedImagePublicationPolicy;
}

interface ProjectPublication<T> extends GenerationInput {
  publish(images: readonly Uint8Array[]): Promise<T>;
}

export interface ImageGenerationUseCaseDependencies {
  readonly imageGeneration?: ImageGenerationPort;
}

/**
 * 这是 Image Generation 与 Assets 的 app-level 协作边界：前者返回 Provider-neutral 字节，
 * 后者建立媒体身份并发布；任何一侧都不反向依赖另一 domain。
 */
export function generateAndPublishImages(input: GenerateAndPublishImagesInput, dependencies?: ImageGenerationUseCaseDependencies): Promise<readonly SavedGeneratedImageInfo[]>;
export function generateAndPublishImages<T>(input: ProjectPublication<T>, dependencies?: ImageGenerationUseCaseDependencies): Promise<T>;
export async function generateAndPublishImages<T>(
  input: GenerateAndPublishImagesInput | ProjectPublication<T>,
  dependencies: ImageGenerationUseCaseDependencies = {},
): Promise<T | readonly SavedGeneratedImageInfo[]> {
  const imageGeneration = dependencies.imageGeneration ?? createImageGenerationPort();
  const generated = await imageGeneration.generate({
    modelId: input.modelId,
    prompt: input.prompt,
    shape: input.shape,
    count: input.count,
    ...(input.referenceImages && input.referenceImages.length > 0
      ? { referenceImages: input.referenceImages }
      : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if ('publish' in input) {
    input.signal?.throwIfAborted();
    return input.publish(generated.images.map(image => image.bytes));
  }
  return Promise.all(generated.images.map(image => publishGeneratedImage({
    bytes: Buffer.from(image.bytes),
    outputDir: input.outputDir,
    originalPrompt: input.prompt,
    model: generated.model,
    policy: input.policy,
  })));
}
