import type {
  ImageGenerationConstraints,
  ImageGenerationModelAbilities,
  ImageGenerationShape,
} from 'src/domains/image-generation';

/**
 * 模型没声明 allowed_sizes 时给 Agent 的常用尺寸（自定义兼容接口常见情况）。
 *
 * 中文备注：
 * - 某些图片生成模型会要求更大的最小像素数（例如 >= 3686400），因此这里补充了常见的大尺寸；
 * - Provider 调用前会按模型目录约束做严格准入，不会静默改写尺寸或根据上游报错重试。
 */
export const IMAGE_GENERATION_SUPPORTED_SIZES = [
  '256x256',
  '512x512',
  '768x768',
  '1024x1024',
  '1152x1152',
  '1536x1536',
  '1920x1920',
  '2048x2048',
  '1024x1792',
  '1792x1024',
  '1080x1920',
  '1920x1080',
  '1440x2560',
  '2560x1440',
] as const;

function nonEmpty(values: readonly string[] | undefined): readonly string[] | undefined {
  const normalized = values?.map(value => value.trim()).filter(value => value.length > 0);
  return normalized && normalized.length > 0 ? normalized : undefined;
}

export function listImageGenerationToolSizes(constraints: ImageGenerationConstraints | undefined): readonly string[] {
  return nonEmpty(constraints?.allowed_sizes) ?? IMAGE_GENERATION_SUPPORTED_SIZES;
}

/**
 * 工具 schema 宣称的默认值与 Agent 省略参数时实际用的值必须是同一个。
 * 1024x1024 最便宜也最通用；Doubao 这类不收小图的模型列表里没有它，退到 2048x2048（其文档默认值）。
 */
export function defaultImageGenerationToolSize(sizes: readonly string[]): string {
  if (sizes.includes('1024x1024')) return '1024x1024';
  if (sizes.includes('2048x2048')) return '2048x2048';
  return sizes[0];
}

export function listImageGenerationToolAspectRatios(
  constraints: ImageGenerationConstraints | undefined,
): readonly string[] {
  return nonEmpty(constraints?.allowed_aspect_ratios) ?? [];
}

export function defaultImageGenerationToolAspectRatio(ratios: readonly string[]): string {
  return ratios.includes('1:1') ? '1:1' : ratios[0];
}

/**
 * 把 Agent 的参数落成领域请求的画面形状。工具 schema 只暴露模型接的那一个参数，
 * 这里拒绝另一个而不是忽略：忽略会让 Agent 以为尺寸生效了，实际 Provider 只进 warnings。
 */
export function resolveImageGenerationToolShape(
  args: { readonly size?: string; readonly aspect_ratio?: string },
  constraints: ImageGenerationConstraints | undefined,
  abilities: ImageGenerationModelAbilities,
): ImageGenerationShape {
  if (abilities.shape === 'aspect_ratio') {
    if (args.size !== undefined) {
      throw new Error('当前图片生成模型只接受 aspect_ratio（例如 16:9），不接受 size。');
    }
    return {
      kind: 'aspect_ratio',
      aspectRatio:
        args.aspect_ratio ??
        defaultImageGenerationToolAspectRatio(listImageGenerationToolAspectRatios(constraints)),
    };
  }
  if (args.aspect_ratio !== undefined) {
    throw new Error('当前图片生成模型只接受 size（例如 1024x1024），不接受 aspect_ratio。');
  }
  return {
    kind: 'size',
    size: args.size ?? defaultImageGenerationToolSize(listImageGenerationToolSizes(constraints)),
  };
}
