import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { FONT_SIZE_ANNOTATION_RECOMMENDED_FLOOR_PT, FONT_SIZE_RECOMMENDED_FLOOR_PT } from '../thresholds.js';

const SMALL_TEXT_ROLES = new Set(['annotation', 'axis-label', 'caption', 'footnote', 'label', 'source']);

/** 自动缩字后的实际字号；保留两位小数，证据里不出现浮点尾巴。 */
export function scaleFontSizes(sizes: number[], layout: SlideElementInfo['textLayout']): number[] {
  const scale = layout?.appliedFontScale ?? 1;
  return scale === 1 ? sizes : sizes.map((size) => Math.round(size * scale * 100) / 100);
}

export function collectElementFontSizes(element: SlideElementInfo): number[] {
  const runSizes = element.paragraphs
    ?.flatMap((paragraph) => paragraph.runs)
    .map((run) => run.fontSize)
    .filter((size): size is number => typeof size === 'number' && Number.isFinite(size) && size > 0)
    ?? [];
  if (runSizes.length > 0) return runSizes;
  return typeof element.fontSize === 'number' && Number.isFinite(element.fontSize) && element.fontSize > 0
    ? [element.fontSize]
    : [];
}

export function resolveRecommendedFontFloor(semanticRole: string | undefined): number {
  return semanticRole != null && SMALL_TEXT_ROLES.has(semanticRole.trim().toLowerCase())
    ? FONT_SIZE_ANNOTATION_RECOMMENDED_FLOOR_PT
    : FONT_SIZE_RECOMMENDED_FLOOR_PT;
}
