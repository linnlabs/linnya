import {
  ImageGenerationFailure,
  type ImageGenerationConstraints,
  type ImageGenerationShape,
} from '../definitions/imageGeneration';

interface PixelSize {
  readonly width: number;
  readonly height: number;
  readonly pixels: number;
}

function parsePixelSize(size: string): PixelSize | undefined {
  const match = /^(\d{1,5})x(\d{1,5})$/i.exec(size);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  const pixels = width * height;
  if (width <= 0 || height <= 0 || !Number.isSafeInteger(pixels)) return undefined;
  return { width, height, pixels };
}

/**
 * 在 Provider 调用前完成尺寸准入。`2K/4K` 等 Provider 原生枚举只有在目录明确允许时合法；
 * 不从上游错误文本反推约束，也不悄悄替换用户请求。
 */
export function resolveImageGenerationSize(
  requestedSize: string,
  constraints: ImageGenerationConstraints | undefined,
): string {
  const size = requestedSize.trim();
  if (!size) {
    throw new ImageGenerationFailure('protocol', 'image_size_invalid', false, '图片尺寸不能为空');
  }

  const allowedSizes = constraints?.allowed_sizes
    ?.map(value => value.trim())
    .filter(value => value.length > 0);
  if (allowedSizes && allowedSizes.length > 0 && !allowedSizes.includes(size)) {
    throw new ImageGenerationFailure(
      'protocol',
      'image_size_not_allowed',
      false,
      `图片尺寸 '${size}' 不在当前模型允许范围内`,
    );
  }

  const parsed = parsePixelSize(size);
  if (!parsed) {
    if (allowedSizes?.includes(size)) return size;
    throw new ImageGenerationFailure(
      'protocol',
      'image_size_invalid',
      false,
      `图片尺寸 '${size}' 不是合法的 WxH 格式或模型原生枚举`,
    );
  }
  if (constraints?.min_pixels !== undefined && parsed.pixels < constraints.min_pixels) {
    throw new ImageGenerationFailure(
      'protocol',
      'image_size_below_minimum',
      false,
      `图片尺寸 '${size}' 低于当前模型最小像素数`,
    );
  }
  if (constraints?.max_pixels !== undefined && parsed.pixels > constraints.max_pixels) {
    throw new ImageGenerationFailure(
      'protocol',
      'image_size_above_maximum',
      false,
      `图片尺寸 '${size}' 超过当前模型最大像素数`,
    );
  }
  return size;
}

/** 预检和执行读取同一份目录约束；只有非空的宽高比清单才限制模型按比例生成。 */
export function readImageGenerationShapeConstraint(constraints: ImageGenerationConstraints | undefined) {
  const ratios = constraints?.allowed_aspect_ratios;
  return ratios?.length ? { kind: 'aspect_ratio' as const, ratios } : { kind: 'size' as const };
}

/**
 * 按模型约束准入画面形状：声明了宽高比列表的模型只接宽高比，其余只接尺寸。
 * 形状与模型不符时请求前失败，不替 Agent 换算（16:9 换成哪个 WxH 由 Provider 决定，换算等于猜）。
 */
export function resolveImageGenerationShape(
  shape: ImageGenerationShape,
  constraints: ImageGenerationConstraints | undefined,
): ImageGenerationShape {
  const accepted = readImageGenerationShapeConstraint(constraints);
  if (accepted.kind === 'aspect_ratio') {
    if (shape.kind !== 'aspect_ratio') {
      throw new ImageGenerationFailure(
        'protocol',
        'image_shape_mismatch',
        false,
        '当前模型只接受宽高比，不接受 WxH 尺寸',
      );
    }
    const aspectRatio = shape.aspectRatio.trim();
    if (!accepted.ratios.includes(aspectRatio)) {
      throw new ImageGenerationFailure(
        'protocol',
        'image_aspect_ratio_not_allowed',
        false,
        `宽高比 '${aspectRatio}' 不在当前模型允许范围内`,
      );
    }
    return { kind: 'aspect_ratio', aspectRatio };
  }
  if (shape.kind !== 'size') {
    throw new ImageGenerationFailure(
      'protocol',
      'image_shape_mismatch',
      false,
      '当前模型只接受 WxH 尺寸，不接受宽高比',
    );
  }
  return { kind: 'size', size: resolveImageGenerationSize(shape.size, constraints) };
}

export function toAiSdkAspectRatio(aspectRatio: string): `${number}:${number}` | undefined {
  const match = /^(\d{1,3}):(\d{1,3})$/.exec(aspectRatio);
  return match ? `${Number(match[1])}:${Number(match[2])}` : undefined;
}

export function toAiSdkPixelSize(size: string): `${number}x${number}` | undefined {
  const parsed = parsePixelSize(size);
  return parsed ? `${parsed.width}x${parsed.height}` : undefined;
}
