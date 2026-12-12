import { readFileSync } from 'node:fs';
import type { Box, ResolvedImageAsset } from '@plugin/slides/shared';
import {
  resolveImageCropRegion,
  resolveImageFitGeometry,
  type ImageCropInsets,
  type ImageFitMode,
  type ImageFocusPoint,
  type NormalizedImageRect,
} from '@plugin/slides/shared/render-geometry';
import { readRasterImageDimensions, type ImageDimensions } from './rasterImageDimensions';

export interface PptxImageFitOptions extends Box {
  readonly sizing?: {
    readonly type: 'crop';
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
}

/**
 * 将 PPTX 图片的原图尺寸解析为编译时几何事实。
 *
 * Slides 的图片在进入 engine 前都已经是 data URI 或本地文件；这里仅读取
 * PNG/JPEG/WebP/SVG 的尺寸头，不解码像素，也不引入图片库。这样 pure PPTX
 * worker 可以在没有浏览器的情况下复用与前端相同的 fit 几何。
 */
export function readImageDimensions(asset: ResolvedImageAsset): ImageDimensions {
  const dimensions = asset.kind === 'data_uri'
    ? readDataUriDimensions(asset.dataUri)
    : readImageDimensionsFromBytes(readFileSync(asset.path));
  if (!dimensions) {
    throw new Error('Slides image dimensions could not be resolved from the image bytes.');
  }
  return dimensions;
}

export interface PptxImageFraming {
  readonly crop?: ImageCropInsets;
  readonly focus?: ImageFocusPoint;
}

/**
 * 生成 PptxGenJS 图片定位。
 *
 * 几何统一来自 resolveImageFitGeometry：source 不是整图时（cover、作者裁剪），
 * 使用“保比例显示的大图 + crop source rect”；contain 先缩成居中的实际图片框。
 * 不能把目标框再作为 sizing 的原图尺寸，否则 PptxGenJS 会把 `srcRect`
 * 算成 0，最终退化成 stretch。未写 fitMode 时与画布一致按 contain 处理。
 */
export function resolvePptxImageFitOptions(
  position: Box,
  asset: ResolvedImageAsset,
  fitMode: ImageFitMode | undefined,
  framing: PptxImageFraming = {},
): PptxImageFitOptions {
  if (fitMode === 'fill' || fitMode === 'stretch') {
    // 拉伸不依赖原图尺寸：裁剪区域直接撑满图片框。
    return withSourceCrop(position, resolveImageCropRegion(framing.crop));
  }

  const naturalSize = readImageDimensions(asset);
  const geometry = resolveImageFitGeometry({
    naturalWidth: naturalSize.width,
    naturalHeight: naturalSize.height,
    boxWidth: position.w,
    boxHeight: position.h,
    fitMode: fitMode ?? 'contain',
    crop: framing.crop,
    focus: framing.focus,
  });
  const destination = geometry.destination;
  return withSourceCrop({
    x: position.x + destination.x * position.w,
    y: position.y + destination.y * position.h,
    w: destination.width * position.w,
    h: destination.height * position.h,
  }, geometry.source);
}

function withSourceCrop(box: Box, source: NormalizedImageRect): PptxImageFitOptions {
  if (source.x === 0 && source.y === 0 && source.width === 1 && source.height === 1) return box;
  const displayWidth = box.w / source.width;
  const displayHeight = box.h / source.height;
  return {
    x: box.x,
    y: box.y,
    w: displayWidth,
    h: displayHeight,
    sizing: {
      type: 'crop',
      x: source.x * displayWidth,
      y: source.y * displayHeight,
      w: box.w,
      h: box.h,
    },
  };
}

function readDataUriDimensions(dataUri: string): ImageDimensions | null {
  if (!dataUri.startsWith('data:')) throw new Error('Slides image data URI is invalid.');
  const comma = dataUri.indexOf(',');
  if (comma <= 5) throw new Error('Slides image data URI is invalid.');
  const header = dataUri.slice(5, comma).split(';');
  const mediaType = header[0]?.toLowerCase() ?? '';
  const payload = dataUri.slice(comma + 1);
  if (header.slice(1).some((part) => part.toLowerCase() === 'base64')) {
    // 常见照片的尺寸在文件头。先解码 3 KiB；带长 EXIF/ICC 的 JPEG 仍读取完整标记链。
    if (mediaType !== 'image/svg+xml' && payload.length > 4096) {
      const prefix = Buffer.from(payload.slice(0, 4096), 'base64');
      const dimensions = readRasterImageDimensions(prefix);
      if (dimensions) return dimensions;
    }
    const bytes = Buffer.from(payload, 'base64');
    return mediaType === 'image/svg+xml' ? readSvgDimensions(bytes.toString('utf8')) : readImageDimensionsFromBytes(bytes);
  }
  return readSvgDimensions(decodeURIComponent(payload));
}

function readImageDimensionsFromBytes(bytes: Buffer): ImageDimensions | null {
  const text = bytes.subarray(0, 512).toString('utf8').trimStart();
  if (text.startsWith('<svg')) return readSvgDimensions(bytes.toString('utf8'));
  return readRasterImageDimensions(bytes);
}

function readSvgDimensions(source: string): ImageDimensions | null {
  const root = /<svg\b([^>]*)>/iu.exec(source)?.[1];
  if (!root) return null;
  const viewBox = /\bviewBox\s*=\s*["']\s*([\d.+-]+)[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)\s*["']/iu
    .exec(root);
  if (viewBox) {
    const width = Number(viewBox[3]);
    const height = Number(viewBox[4]);
    if (width > 0 && height > 0) return { width, height };
  }
  const width = readSvgLength(root, 'width');
  const height = readSvgLength(root, 'height');
  return width && height ? { width, height } : null;
}

function readSvgLength(root: string, name: string): number | null {
  const value = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([\\d.]+)`, 'iu').exec(root)?.[1];
  const parsed = value == null ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
