/**
 * 画面形状只能二选一：WxH 尺寸或宽高比。哪一种由模型约束决定（见 ImageGenerationConstraints），
 * 不能两个都传再让 Provider 挑，否则不接的那个只进 warnings，Agent 会以为自己定了尺寸。
 */
export type ImageGenerationShape =
  | { readonly kind: 'size'; readonly size: string }
  | { readonly kind: 'aspect_ratio'; readonly aspectRatio: string };

export interface ImageGenerationRequest {
  /** 谁为了什么调用，格式与文字请求的用途相同。Host 只用它记用量和写日志。 */
  readonly purpose: string;
  readonly modelId: string;
  readonly prompt: string;
  readonly shape: ImageGenerationShape;
  readonly count: number;
  /** 参考图或编辑对象的已解码字节；只有模型声明支持时才会出现。 */
  readonly referenceImages?: readonly Uint8Array[];
  readonly signal?: AbortSignal;
}

export interface GeneratedImage {
  readonly bytes: Uint8Array;
}

export interface ImageGenerationResult {
  readonly model: string;
  readonly images: readonly GeneratedImage[];
}

export interface ImageGenerationConstraints {
  readonly min_pixels?: number;
  readonly max_pixels?: number;
  readonly allowed_sizes?: readonly string[];
  /** 只接宽高比的协议（Gemini、xAI）写这一项；有它时请求必须给宽高比，不能给尺寸。 */
  readonly allowed_aspect_ratios?: readonly string[];
}

/** 工具 schema 只读这一份结论，决定向 Agent 暴露哪些参数。 */
export interface ImageGenerationModelAbilities {
  readonly shape: 'size' | 'aspect_ratio';
  readonly referenceImages: boolean;
}

export type ImageGenerationFailureKind = 'aborted' | 'transport' | 'provider' | 'protocol';

export class ImageGenerationFailure extends Error {
  constructor(
    readonly kind: ImageGenerationFailureKind,
    readonly code: string,
    readonly retryable: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'ImageGenerationFailure';
  }
}

export interface ImageGenerationPort {
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}
