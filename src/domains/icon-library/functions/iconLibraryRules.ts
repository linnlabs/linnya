import { detectSupportedImageMediaType } from '../../../shared/media/image-inspection';
import type { IconSourceFormat } from '../definitions/iconLibrary';

export const SVG_TINT_RENDER_SIZE = 64;
export const TINT_ALPHA_THRESHOLD = 32;
export const TINT_CHANNEL_TOLERANCE = 12;

export interface SvgPixelAnalysis {
  /** 只要有一个非全透明像素就算真的画出来了。 */
  readonly visible: boolean;
  /** 透明度大于 32 的像素里，任意两点 RGB 每通道相差都不超过 12。 */
  readonly tintable: boolean;
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function looksLikeSvgDocument(text: string): boolean {
  let rest = text.replace(/^\uFEFF/u, '').trimStart();
  for (;;) {
    if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end === -1) return false;
      rest = rest.slice(end + 2).trimStart();
      continue;
    }
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end === -1) return false;
      rest = rest.slice(end + 3).trimStart();
      continue;
    }
    if (/^<!DOCTYPE\b/iu.test(rest)) {
      const end = rest.indexOf('>');
      if (end === -1) return false;
      rest = rest.slice(end + 1).trimStart();
      continue;
    }
    break;
  }
  return /^<svg(?:\s|\/?>|$)/iu.test(rest);
}

/** 位图按 magic bytes 交给共享识别；其余才按 UTF-8 文本判断根节点是否为 `<svg>`。 */
export function detectIconSourceFormat(bytes: Uint8Array): IconSourceFormat | null {
  const bitmap = detectSupportedImageMediaType(Buffer.from(bytes));
  if (bitmap) return bitmap;
  const text = decodeUtf8(bytes);
  if (text === null) return null;
  return looksLikeSvgDocument(text) ? 'svg' : null;
}

function unpremultipliedChannel(channel: number, alpha: number): number {
  return Math.min(255, Math.round((channel * 255) / alpha));
}

export function analyzeSvgPixels(input: {
  readonly data: Uint8Array;
  readonly premultiplied: boolean;
}): SvgPixelAnalysis {
  let visible = false;
  let tintSamples = 0;
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;

  for (let index = 0; index + 3 < input.data.length; index += 4) {
    const alpha = input.data[index + 3]!;
    if (alpha === 0) continue;
    visible = true;
    if (alpha <= TINT_ALPHA_THRESHOLD) continue;

    // sharp 的 raw 结果会标明是否已经预乘；按需还原成未预乘颜色再比较，避免半透明边缘被压暗后误判。
    const red = input.premultiplied ? unpremultipliedChannel(input.data[index]!, alpha) : input.data[index]!;
    const green = input.premultiplied
      ? unpremultipliedChannel(input.data[index + 1]!, alpha)
      : input.data[index + 1]!;
    const blue = input.premultiplied
      ? unpremultipliedChannel(input.data[index + 2]!, alpha)
      : input.data[index + 2]!;
    tintSamples += 1;
    if (red < minR) minR = red;
    if (red > maxR) maxR = red;
    if (green < minG) minG = green;
    if (green > maxG) maxG = green;
    if (blue < minB) minB = blue;
    if (blue > maxB) maxB = blue;
  }

  return {
    visible,
    tintable:
      tintSamples > 0 &&
      maxR - minR <= TINT_CHANNEL_TOLERANCE &&
      maxG - minG <= TINT_CHANNEL_TOLERANCE &&
      maxB - minB <= TINT_CHANNEL_TOLERANCE,
  };
}
