import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';

export function measureVisibleImage(
  size: NonNullable<SlideElementInfo['imageNaturalSizePx']>,
  fit: NonNullable<SlideElementInfo['imageFit']>,
  crop: SlideElementInfo['imageCrop'],
  w: number,
  h: number,
) {
  const { left, top, right, bottom } = crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const visibleW = size.width * Math.max(0, 1 - left - right);
  const visibleH = size.height * Math.max(0, 1 - top - bottom);
  if (visibleW <= 0 || visibleH <= 0) return null;
  const horizontal = visibleW / w;
  const vertical = visibleH / h;
  const effectivePpi = fit === 'contain' ? Math.max(horizontal, vertical) : Math.min(horizontal, vertical);
  return { visibleW, visibleH, effectivePpi };
}

/** 拉伸的是裁剪后的区域。沿用宽高比计算的最小比例，分辨率检查则跳过完全不可见的图。 */
export function croppedImageAspect(aspect: number, crop: SlideElementInfo['imageCrop']): number {
  return crop
    ? aspect * Math.max(0.01, 1 - crop.left - crop.right) / Math.max(0.01, 1 - crop.top - crop.bottom)
    : aspect;
}
