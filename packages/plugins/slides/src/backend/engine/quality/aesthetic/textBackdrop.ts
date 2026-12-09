/**
 * 文字底下实际是什么颜色，两条路：
 *
 * 1. 直接算（{@link sampleTextBackdrop}）：沿最终字行取样，每点按绘制顺序把下方各层叠起来。
 *    认得纯色、线性与径向渐变（带透明度）的形状，以及纯色或渐变的页面底。
 * 2. 读渲染出的底图（{@link sampleRenderedTextBackdrop}）：照片、磨砂底图、图表、SVG 的像素算不出来，
 *    直接算时这些点记为“要渲染”，由 inspection 画一张只含文字下方各层的底图，再在同样的位置读像素。
 *
 * 一个点都没落在任何层上、页面底也不是图片的文字不判，沿用原规则只看“压在东西上的字”。
 */

import { linearToSrgbChannel, srgbChannelToLinear } from '@linnya/color-core';
import type { SlideElementInfo, SlideInfo } from '@plugin/slides/shared';
import { resolveGradientPosition, type Paint } from '@plugin/slides/shared/visual/paint';
import { parseHex, type RgbColor } from '../colorUtils.js';
import type { TextBackdropRaster } from '../definitions/textBackdropRaster.js';
import { buildFinalTextLineOccupancies } from '../functions/buildTextLineOccupancy.js';
import {
  shapeCoversPoint,
  shapeNormalizedPoint,
  type ShapePointCoverage,
  type SlidePoint,
} from '../functions/shapeCoversPoint.js';

type PositionedElement = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };
type SlideBackdrop = Pick<SlideInfo, 'backgroundPaint' | 'backgroundImage'>;
type SlideSize = { width: number; height: number };

export interface TextBackdropSample {
  /** 文字下方叠出来（或渲染出来）的底色 */
  readonly color: RgbColor;
  /** 该点最上层的那一层，作为 finding 的容器节点；只压在页面背景图上时没有 */
  readonly topLayer?: PositionedElement;
}

export interface TextBackdropSampling {
  /** 实际取样的点数（含判断不了、不判的点） */
  readonly sampleCount: number;
  /** 颜色确定、且压在东西上的点 */
  readonly samples: readonly TextBackdropSample[];
}

export interface AnalyticTextBackdropSampling extends TextBackdropSampling {
  /** 有点落在照片、图表等算不出颜色的层上：这段文字应改读渲染出的底图 */
  readonly needsRender: boolean;
}

/** 每行在 1/4、1/2、3/4 宽处取样；读底图时每个点代表这一行的三分之一。 */
const SAMPLE_FRACTIONS = [0.25, 0.5, 0.75] as const;
/** 字形大致占行高中间六成；取样列的上下端各收 20%，细线、卡片边只擦过行距时不算垫在字下。 */
const GLYPH_BAND_INSET = 0.2;
/** 上层累计不透明度到这里就看不到更下层了。 */
const OPAQUE_REMAINDER = 0.001;
const PAPER_WHITE: RgbColor = { r: 255, g: 255, b: 255 };

/**
 * @param layersBelow 文字下方的元素，按绘制顺序从上到下排列
 */
export function sampleTextBackdrop(
  text: PositionedElement,
  layersBelow: readonly PositionedElement[],
  slide: SlideBackdrop,
  slideSize: SlideSize,
): AnalyticTextBackdropSampling {
  const columns = buildSampleColumns(text);
  const outcomes = columns.map((column) => resolveColumnBackdrop(column, layersBelow, slide, slideSize));
  return {
    sampleCount: columns.length,
    samples: outcomes.flatMap((outcome) => (outcome.kind === 'color' ? [outcome.sample] : [])),
    needsRender: outcomes.some((outcome) => outcome.kind === 'render'),
  };
}

/**
 * 在渲染出的底图上读字下颜色：每个取样点取这一行三分之一宽、字形带高度内的像素，
 * 在线性光里求平均再换回 sRGB。照片纹理明暗交错时，人看到的是混合后的亮度，
 * 直接平均 sRGB 数值会把“半白半黑”算成偏暗的中灰，放过看不清的白字。
 */
export function sampleRenderedTextBackdrop(
  text: PositionedElement,
  layersBelow: readonly PositionedElement[],
  slide: SlideBackdrop,
  raster: TextBackdropRaster,
  slideSize: SlideSize,
): TextBackdropSampling {
  const columns = buildSampleColumns(text);
  const samples: TextBackdropSample[] = [];
  for (const column of columns) {
    const topLayer = layersBelow.find((layer) => !isStrokeLayer(layer) && boxContains(layer.position, column.center));
    // 与直接算同一范围：什么都没压着、页面底也不是图片的点不判。
    if (!topLayer && slide.backgroundImage !== true) continue;
    samples.push({ color: averageCellColor(raster, slideSize, column.cell), ...(topLayer ? { topLayer } : {}) });
  }
  return { sampleCount: columns.length, samples };
}

interface SampleColumn {
  readonly top: SlidePoint;
  readonly center: SlidePoint;
  readonly bottom: SlidePoint;
  /** 读底图时这个点代表的区域：行宽的三分之一 × 字形带 */
  readonly cell: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

function buildSampleColumns(text: PositionedElement): SampleColumn[] {
  // 导入稿没有最终排版时只能用文本框中线；生成稿都有字行。
  const bands = text.textLayout
    ? buildFinalTextLineOccupancies(text).map((line) => line.box)
    : [text.position];
  return bands.flatMap((band) => SAMPLE_FRACTIONS.map((fraction, index) => {
    const x = band.x + band.w * fraction;
    return {
      top: { x, y: band.y + band.h * GLYPH_BAND_INSET },
      center: { x, y: band.y + band.h / 2 },
      bottom: { x, y: band.y + band.h * (1 - GLYPH_BAND_INSET) },
      cell: {
        x: band.x + (band.w * index) / SAMPLE_FRACTIONS.length,
        y: band.y + band.h * GLYPH_BAND_INSET,
        w: band.w / SAMPLE_FRACTIONS.length,
        h: band.h * (1 - 2 * GLYPH_BAND_INSET),
      },
    };
  }));
}

interface PaintLayer {
  readonly color: RgbColor;
  readonly alpha: number;
}

/** color：算出了颜色；off_shape：什么都没压着，不判；render：要读渲染出的底图。 */
type ColumnBackdrop =
  | { readonly kind: 'color'; readonly sample: TextBackdropSample }
  | { readonly kind: 'off_shape' }
  | { readonly kind: 'render' };

const OFF_SHAPE: ColumnBackdrop = { kind: 'off_shape' };
const NEEDS_RENDER: ColumnBackdrop = { kind: 'render' };

function resolveColumnBackdrop(
  column: SampleColumn,
  layersBelow: readonly PositionedElement[],
  slide: SlideBackdrop,
  slideSize: SlideSize,
): ColumnBackdrop {
  const stack: PaintLayer[] = [];
  let topShape: PositionedElement | undefined;
  let remainder = 1;

  for (const layer of layersBelow) {
    if (isStrokeLayer(layer)) continue;
    const coverage = columnCoverage(layer, column);
    if (coverage === 'outside') continue;
    // 照片、图表等像素未知，曲线轮廓判断不了覆盖：这一列交给渲染出的底图。
    if (coverage === 'unknown' || layer.type !== 'shape') return NEEDS_RENDER;
    const paint = layer.shapeVisual?.paint;
    if (paint == null || paint.type === 'none') continue;
    const sampled = samplePaint(paint, shapeNormalizedPoint(layer, column.center));
    if (!sampled) return NEEDS_RENDER;
    const alpha = sampled.alpha * (layer.opacity ?? 1);
    if (alpha <= 0) continue;
    topShape ??= layer;
    stack.push({ color: sampled.color, alpha });
    remainder *= 1 - alpha;
    if (remainder < OPAQUE_REMAINDER) break;
  }
  if (!topShape) return slide.backgroundImage === true ? NEEDS_RENDER : OFF_SHAPE;

  let color: RgbColor;
  if (remainder < OPAQUE_REMAINDER) {
    color = stack[stack.length - 1].color;
  } else {
    const page = samplePageBackground(slide, slideSize, column.center);
    if (!page) return NEEDS_RENDER;
    color = page;
  }
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    color = mixRgb(color, stack[index].color, stack[index].alpha);
  }
  return { kind: 'color', sample: { color, topLayer: topShape } };
}

/** 下层的字和公式只是笔画，组合本身没有填充（它的子元素各自参与），都不构成底。 */
function isStrokeLayer(layer: PositionedElement): boolean {
  return layer.type === 'text' || layer.type === 'formula' || layer.type === 'group';
}

/** 取样列的上中下三点都在形状里才算垫在字下；只擦过一部分（细线、卡片边）的层跳过。 */
function columnCoverage(layer: PositionedElement, column: SampleColumn): ShapePointCoverage {
  if (layer.type !== 'shape') {
    // 照片、图表等只能按外接框判断是否压在这一列下面。
    return boxContains(layer.position, column.top) && boxContains(layer.position, column.bottom) ? 'inside' : 'outside';
  }
  const coverages = [column.top, column.center, column.bottom].map((point) => shapeCoversPoint(layer, point));
  if (coverages.includes('unknown')) return 'unknown';
  return coverages.every((coverage) => coverage === 'inside') ? 'inside' : 'outside';
}

function boxContains(box: PositionedElement['position'], point: SlidePoint): boolean {
  return point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
}

function samplePageBackground(slide: SlideBackdrop, slideSize: SlideSize, point: SlidePoint): RgbColor | null {
  if (slide.backgroundImage === true) return null;
  const paint = slide.backgroundPaint;
  if (paint == null || paint.type === 'none') return null;
  const sampled = samplePaint(paint, { x: point.x / slideSize.width, y: point.y / slideSize.height });
  if (!sampled) return null;
  // 页面底的透明部分在放映时露出白纸。
  return mixRgb(PAPER_WHITE, sampled.color, sampled.alpha);
}

/**
 * 按 Canvas 规则在预乘透明度空间插值色标；端点外取端点色。
 * 颜色解析不了（导入稿可能带来不认识的写法）就返回 null，这一点交给渲染出的底图，不猜颜色。
 */
function samplePaint(paint: Exclude<Paint, { type: 'none' }>, point: SlidePoint): PaintLayer | null {
  if (paint.type === 'solid') {
    const color = parseHex(paint.color);
    return color ? { color, alpha: paint.opacity ?? 1 } : null;
  }
  const position = resolveGradientPosition(paint, point);
  const stops = [...paint.stops].sort((left, right) => left.position - right.position);
  const after = stops.findIndex((stop) => stop.position >= position);
  const upper = stops[after === -1 ? stops.length - 1 : after];
  const lower = after <= 0 ? upper : stops[after - 1];
  const lowerRgb = parseHex(lower.color);
  const upperRgb = parseHex(upper.color);
  if (!lowerRgb || !upperRgb) return null;
  const span = upper.position - lower.position;
  const weight = span > 0 ? (position - lower.position) / span : 0;
  const lowerAlpha = lower.opacity ?? 1;
  const upperAlpha = upper.opacity ?? 1;
  const alpha = lowerAlpha + (upperAlpha - lowerAlpha) * weight;
  if (alpha <= 0) return { color: lowerRgb, alpha: 0 };
  const channel = (key: keyof RgbColor) =>
    (lowerRgb[key] * lowerAlpha * (1 - weight) + upperRgb[key] * upperAlpha * weight) / alpha;
  return { color: { r: channel('r'), g: channel('g'), b: channel('b') }, alpha };
}

function mixRgb(base: RgbColor, top: RgbColor, alpha: number): RgbColor {
  return {
    r: base.r * (1 - alpha) + top.r * alpha,
    g: base.g * (1 - alpha) + top.g * alpha,
    b: base.b * (1 - alpha) + top.b * alpha,
  };
}

/** 区域不足一个像素时至少读它中心所在的那一个；透明像素按放映时露出的白纸算。 */
function averageCellColor(raster: TextBackdropRaster, slideSize: SlideSize, cell: SampleColumn['cell']): RgbColor {
  const scaleX = raster.widthPx / slideSize.width;
  const scaleY = raster.heightPx / slideSize.height;
  const toPixel = (value: number, scale: number, limit: number) => Math.min(limit - 1, Math.max(0, Math.floor(value * scale)));
  const left = toPixel(cell.x, scaleX, raster.widthPx);
  const top = toPixel(cell.y, scaleY, raster.heightPx);
  const right = Math.max(left + 1, Math.min(raster.widthPx, Math.ceil((cell.x + cell.w) * scaleX)));
  const bottom = Math.max(top + 1, Math.min(raster.heightPx, Math.ceil((cell.y + cell.h) * scaleY)));
  const sum = { r: 0, g: 0, b: 0 };
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const offset = (y * raster.widthPx + x) * 4;
      const alpha = raster.rgba[offset + 3] / 255;
      sum.r += srgbChannelToLinear(raster.rgba[offset] * alpha + PAPER_WHITE.r * (1 - alpha));
      sum.g += srgbChannelToLinear(raster.rgba[offset + 1] * alpha + PAPER_WHITE.g * (1 - alpha));
      sum.b += srgbChannelToLinear(raster.rgba[offset + 2] * alpha + PAPER_WHITE.b * (1 - alpha));
    }
  }
  const count = (right - left) * (bottom - top);
  return {
    r: linearToSrgbChannel(sum.r / count),
    g: linearToSrgbChannel(sum.g / count),
    b: linearToSrgbChannel(sum.b / count),
  };
}
