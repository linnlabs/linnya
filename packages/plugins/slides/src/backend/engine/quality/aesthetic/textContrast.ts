import { toHex } from '@linnya/color-core';
import {
  flattenSlideElements,
  type PresentationInfo,
  type SlideElementInfo,
  type SlideInfo,
} from '@plugin/slides/shared/presentationInfo';
import { parseHex, wcagContrastRatio, type RgbColor } from '../colorUtils.js';
import type {
  TextBackdropRasters,
  TextBackdropRenderPlan,
} from '../definitions/textBackdropRaster.js';
import { buildDiagnosticNodeRef } from '../functions/buildDiagnosticNodeRef.js';
import { hasDecorativeRole } from '../SpatialSemantics.js';
import { sampleRenderedTextBackdrop, sampleTextBackdrop } from './textBackdrop.js';
import { TEXT_CONTRAST_MIN_RATIO } from './thresholds.js';
import type { AestheticLintIssue } from './types.js';

type PositionedSlideElement = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };
type SlideBackdrop = Pick<SlideInfo, 'backgroundPaint' | 'backgroundImage'>;
type SlideSize = { width: number; height: number };

interface ContrastSubject {
  readonly text: PositionedSlideElement;
  readonly textColor: string;
  readonly textRgb: RgbColor;
  /** 文字下方的元素，按绘制顺序从上到下 */
  readonly layersBelow: readonly PositionedSlideElement[];
}

/**
 * 文字与它底下实际颜色的 WCAG 对比度 < 3.0 → warning。
 *
 * 底色沿最终字行取样（见 textBackdrop）：能直接算的（纯色、渐变、圆和多边形、半透明叠层、页面底）直接算；
 * 压在照片、磨砂底图、图表上的文字，由 inspection 先按 {@link planTextBackdropRenders} 画出只含文字下方各层的底图，
 * 经 `rasters` 交进来，读真实像素。没交底图时（规划之外的调用方、底图资源加载失败）这些点不判，不猜颜色。
 * 报告取对比度最差的一点，并给出有几个点低于阈值，便于区分“整段看不清”和“擦边一小段”。
 *
 * 为什么不分大小字体阈值？
 * - 当前 `textStyle.fontSize` 仅是首 run 字号，无法确切判断"主体字号"。
 * - 统一用 3.0（WCAG AA 大字下限）：
 *   - 命中即"几乎不可读"（白底浅黄 / 浅蓝底白字等极端情况）。
 *   - 不会把"3.5 的灰底白字 body"误报。
 */
export function lintTextContrast(
  slideNumber: number,
  slide: SlideBackdrop,
  slideSize: SlideSize,
  elements: SlideElementInfo[],
  rasters?: TextBackdropRasters,
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  for (const { text, textColor, textRgb, layersBelow } of collectContrastSubjects(elements)) {
    const raster = text.nodeId ? rasters?.get(text.nodeId) : undefined;
    const { sampleCount, samples } = raster
      ? sampleRenderedTextBackdrop(text, layersBelow, slide, raster, slideSize)
      : sampleTextBackdrop(text, layersBelow, slide, slideSize);
    const rated = samples.map((sample) => ({ sample, ratio: wcagContrastRatio(textRgb, sample.color) }));
    const below = rated.filter(({ ratio }) => ratio < TEXT_CONTRAST_MIN_RATIO);
    if (below.length === 0) continue;
    const worst = below.reduce((left, right) => (right.ratio < left.ratio ? right : left));

    issues.push({
      code: 'text_contrast_low',
      severity: 'warning',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'color_contrast',
        textNode: buildDiagnosticNodeRef(text),
        ...(worst.sample.topLayer ? { containerNode: buildDiagnosticNodeRef(worst.sample.topLayer) } : {}),
        textColor,
        backgroundColor: toHex([worst.sample.color.r, worst.sample.color.g, worst.sample.color.b]).toUpperCase(),
        contrastRatio: worst.ratio,
        thresholdRatio: TEXT_CONTRAST_MIN_RATIO,
        containerInference: raster ? 'rendered_backdrop' : 'topmost_shape_under_text',
        sampleCount,
        belowThresholdSampleCount: below.length,
      },
    });
  }
  return issues;
}

/**
 * 哪些文字要读渲染出的底图：直接算时有点落在照片、图表等像素未知的层上。
 *
 * 一页尽量只画一张：从层序最高的那段文字往下画，比某段文字高的非文字层只要不碰到它的框，
 * 画进图里也不影响它字下的像素，这段文字就共用这张图。磨砂卡这类“每段字各垫一张卡”的页面，
 * 若按“下方层完全相同才共用”分组，一页会画十几张（真实稿实测）；碰到框的层多半本来就盖住了字，很少见。
 *
 * 组合里的文字跳过：组内子元素的层序与页面顶层不在同一坐标系，画不出“它下方”的那张图。
 */
export function planTextBackdropRenders(info: PresentationInfo): TextBackdropRenderPlan[] {
  const plans: TextBackdropRenderPlan[] = [];
  for (const slide of info.slides) {
    const positioned = flattenSlideElements(slide.elements);
    // 与 inspection 画底图的口径一致：只画顶层非文字层。
    const backdropLayers = positioned.flatMap((element) => (
      !element.parentNodeId && element.position && element.zIndex != null
        && (element.type !== 'text' || element.shapeVisual?.paint) && element.type !== 'formula'
        ? [{ zIndex: element.zIndex, footprint: rotatedFootprint(element.position, element.rotation) }]
        : []
    ));
    let pending = collectContrastSubjects(positioned).flatMap(({ text, layersBelow }) => (
      !text.parentNodeId && text.nodeId && text.zIndex != null
        && sampleTextBackdrop(text, layersBelow, slide, info.slideSize).needsRender
        ? [{ nodeId: text.nodeId, zIndex: text.zIndex, box: text.position }]
        : []
    )).sort((left, right) => right.zIndex - left.zIndex);
    while (pending.length > 0) {
      const belowZIndex = pending[0].zIndex;
      const covered = pending.filter((text) => !backdropLayers.some((layer) => (
        layer.zIndex > text.zIndex && layer.zIndex <= belowZIndex && boxesOverlap(layer.footprint, text.box)
      )));
      plans.push({ slideNumber: slide.number, belowZIndex, textNodeIds: covered.map((text) => text.nodeId) });
      pending = pending.filter((text) => !covered.includes(text));
    }
  }
  return plans;
}

type Box = PositionedSlideElement['position'];

/** 旋转后的外接框：旋转的卡片可能斜着压到字，不能只看未旋转的框。 */
function rotatedFootprint(box: Box, rotationDegrees: number | undefined): Box {
  if (!rotationDegrees) return box;
  const radians = (rotationDegrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const w = box.w * cos + box.h * sin;
  const h = box.w * sin + box.h * cos;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function boxesOverlap(left: Box, right: Box): boolean {
  return left.x < right.x + right.w && right.x < left.x + left.w
    && left.y < right.y + right.h && right.y < left.y + left.h;
}

function collectContrastSubjects(elements: readonly SlideElementInfo[]): ContrastSubject[] {
  // 没有 zIndex 的导入元素按出现顺序绘制。
  const ordered = elements
    .map((element, index) => ({ element, order: element.zIndex ?? index }))
    .filter((entry): entry is { element: PositionedSlideElement; order: number } => entry.element.position != null);
  const subjects: ContrastSubject[] = [];
  for (const { element: text, order: textOrder } of ordered) {
    // 淡化水印、压暗的巨型序号本来就不追求可读对比度。
    if (text.type !== 'text' || hasDecorativeRole(text.semanticRole)) continue;
    if (!text.textColor) continue;
    const textRgb = parseHex(text.textColor);
    if (!textRgb) continue;
    const layersBelow = ordered
      // 框底在同一对象的字形下方，也会影响更高图层的文字；只在取样时视作矩形。
      .filter(({ order, element }) => order < textOrder || (element === text && element.shapeVisual?.paint))
      .sort((left, right) => right.order - left.order)
      .map(({ element }): PositionedSlideElement => element.type === 'text' && element.shapeVisual?.paint
        ? { ...element, type: 'shape' } : element);
    subjects.push({ text, textColor: text.textColor, textRgb, layersBelow });
  }
  return subjects;
}
