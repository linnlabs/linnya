import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { buildDiagnosticNodeRef } from '../functions/buildDiagnosticNodeRef.js';
import {
  IMAGE_ASPECT_TOLERANCE,
  IMAGE_RESOLUTION_MIN_DISPLAY_IN,
  IMAGE_RESOLUTION_MIN_RATIO,
  IMAGE_RESOLUTION_REFERENCE_WIDTH_PX,
} from './thresholds.js';
import type { AestheticLintIssue } from './types.js';
import { measureVisibleImage, croppedImageAspect } from './functions/imageGeometry.js';

/**
 * 图片元素 fit=stretch 且元素宽高比与 imageNaturalAspect 偏差 > 10% → warning。
 *
 * 仅 stretch 模式有压扁/拉伸风险——cover/contain/fill 都保留宽高比或裁剪。
 * 缺少 imageNaturalAspect 时跳过（PptxReader 路径暂无该数据）。
 */
export function lintImageAspect(
  slideNumber: number,
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  for (const el of elements) {
    if (el.type !== 'image') continue;
    if (el.imageFit !== 'stretch') continue;
    if (!el.position || el.position.w <= 0 || el.position.h <= 0) continue;
    if (typeof el.imageNaturalAspect !== 'number' || el.imageNaturalAspect <= 0) continue;

    const elementAspect = el.position.w / el.position.h;
    const naturalAspect = croppedImageAspect(el.imageNaturalAspect, el.imageCrop);
    const deviation = Math.abs(elementAspect / naturalAspect - 1);
    if (deviation <= IMAGE_ASPECT_TOLERANCE) continue;

    issues.push({
      code: 'image_aspect_distorted',
      severity: 'warning',
      confidence: 'high',
      slides: [slideNumber],
      evidence: {
        kind: 'image_aspect',
        node: buildDiagnosticNodeRef(el),
        fitMode: 'stretch',
        frameAspect: elementAspect,
        naturalAspect,
        deviationRatio: deviation,
        thresholdRatio: IMAGE_ASPECT_TOLERANCE,
      },
    });
  }
  return issues;
}

/**
 * 按 fitMode 估算图片可见区域在页面上每英寸分到多少源像素，与 1920px 宽放映所需像素比较。
 * contain 取整图缩放，cover/fill 取覆盖缩放，stretch 取两轴中较差的一轴；裁剪先扣掉被裁部分。
 */
export function lintImageResolution(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  const targetPpi = IMAGE_RESOLUTION_REFERENCE_WIDTH_PX / slideSize.width;
  for (const el of elements) {
    if (el.type !== 'image' || !el.position || !el.imageNaturalSizePx) continue;
    const { w, h } = el.position;
    if (w < IMAGE_RESOLUTION_MIN_DISPLAY_IN || h <= 0) continue;
    const visible = measureVisibleImage(el.imageNaturalSizePx, el.imageFit ?? 'contain', el.imageCrop, w, h);
    if (!visible) continue;
    const { visibleW, visibleH, effectivePpi } = visible;
    const ratio = effectivePpi / targetPpi;
    if (ratio >= IMAGE_RESOLUTION_MIN_RATIO) continue;
    issues.push({
      code: 'image_resolution_low',
      severity: 'warning',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'image_resolution',
        node: buildDiagnosticNodeRef(el),
        fitMode: el.imageFit ?? 'contain',
        visibleWidthPx: Math.round(visibleW),
        visibleHeightPx: Math.round(visibleH),
        effectivePpi: Math.round(effectivePpi),
        targetPpi: Math.round(targetPpi),
        ratio,
        thresholdRatio: IMAGE_RESOLUTION_MIN_RATIO,
      },
    });
  }
  return issues;
}
