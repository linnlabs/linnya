/**
 * 文字底下实际是什么颜色：沿最终字行取样，每个点按绘制顺序把下方各层叠起来。
 *
 * 只认得出颜色确定的层：纯色、线性与径向渐变（带透明度）的形状，以及纯色或渐变的页面底。
 * 照片、图表、表格、SVG 的像素这里拿不到，取样点落在它们上面（且上层没有完全盖住）就算“不知道”，
 * 不猜颜色；一个点都没落在形状上的文字也不判，沿用原规则只看形状底的范围。
 */

import type { SlideElementInfo, SlideInfo } from '@plugin/slides/shared';
import { resolveGradientPosition, type Paint } from '@plugin/slides/shared/visual/paint';
import { parseHex, type RgbColor } from '../colorUtils.js';
import { buildFinalTextLineOccupancies } from '../functions/buildTextLineOccupancy.js';
import {
  shapeCoversPoint,
  shapeNormalizedPoint,
  type ShapePointCoverage,
  type SlidePoint,
} from '../functions/shapeCoversPoint.js';

type PositionedElement = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };

export interface TextBackdropSample {
  /** 按绘制顺序叠出来的底色 */
  readonly color: RgbColor;
  /** 该点最上层的形状，作为 finding 的容器节点 */
  readonly topShape: PositionedElement;
}

export interface TextBackdropSampling {
  /** 实际取样的点数（含判断不了的点） */
  readonly sampleCount: number;
  /** 颜色确定、且至少落在一个形状上的点 */
  readonly samples: readonly TextBackdropSample[];
}

/** 每行在 1/4、1/2、3/4 宽处取样。 */
const SAMPLE_FRACTIONS = [0.25, 0.5, 0.75] as const;
/** 字形大致占行高中间六成；取样列的上下端各收 20%，细线、卡片边只擦过行距时不算垫在字下。 */
const GLYPH_BAND_INSET = 0.2;
/** 上层累计不透明度到这里就看不到更下层了。 */
const OPAQUE_REMAINDER = 0.001;

/**
 * @param layersBelow 文字下方的元素，按绘制顺序从上到下排列
 */
export function sampleTextBackdrop(
  text: PositionedElement,
  layersBelow: readonly PositionedElement[],
  slide: Pick<SlideInfo, 'backgroundPaint' | 'backgroundImage'>,
  slideSize: { width: number; height: number },
): TextBackdropSampling {
  const columns = buildSampleColumns(text);
  const samples: TextBackdropSample[] = [];
  for (const column of columns) {
    const sample = resolveColumnBackdrop(column, layersBelow, slide, slideSize);
    if (sample) samples.push(sample);
  }
  return { sampleCount: columns.length, samples };
}

interface SampleColumn {
  readonly top: SlidePoint;
  readonly center: SlidePoint;
  readonly bottom: SlidePoint;
}

function buildSampleColumns(text: PositionedElement): SampleColumn[] {
  // 导入稿没有最终排版时只能用文本框中线；生成稿都有字行。
  const bands = text.textLayout
    ? buildFinalTextLineOccupancies(text).map((line) => line.box)
    : [text.position];
  return bands.flatMap((band) => SAMPLE_FRACTIONS.map((fraction) => {
    const x = band.x + band.w * fraction;
    return {
      top: { x, y: band.y + band.h * GLYPH_BAND_INSET },
      center: { x, y: band.y + band.h / 2 },
      bottom: { x, y: band.y + band.h * (1 - GLYPH_BAND_INSET) },
    };
  }));
}

interface PaintLayer {
  readonly color: RgbColor;
  readonly alpha: number;
}

function resolveColumnBackdrop(
  column: SampleColumn,
  layersBelow: readonly PositionedElement[],
  slide: Pick<SlideInfo, 'backgroundPaint' | 'backgroundImage'>,
  slideSize: { width: number; height: number },
): TextBackdropSample | null {
  const stack: PaintLayer[] = [];
  let topShape: PositionedElement | undefined;
  let remainder = 1;

  for (const layer of layersBelow) {
    // 下层的字和公式只是笔画，不构成底。
    if (layer.type === 'text' || layer.type === 'formula' || layer.type === 'group') continue;
    const coverage = columnCoverage(layer, column);
    if (coverage === 'outside') continue;
    if (coverage === 'unknown' || layer.type !== 'shape') return null;
    const paint = layer.shapeVisual?.paint;
    if (paint == null || paint.type === 'none') continue;
    const sampled = samplePaint(paint, shapeNormalizedPoint(layer, column.center));
    if (!sampled) return null;
    const alpha = sampled.alpha * (layer.opacity ?? 1);
    if (alpha <= 0) continue;
    topShape ??= layer;
    stack.push({ color: sampled.color, alpha });
    remainder *= 1 - alpha;
    if (remainder < OPAQUE_REMAINDER) break;
  }
  if (!topShape) return null;

  let color: RgbColor;
  if (remainder < OPAQUE_REMAINDER) {
    color = stack[stack.length - 1].color;
  } else {
    const page = samplePageBackground(slide, slideSize, column.center);
    if (!page) return null;
    color = page;
  }
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    color = mixRgb(color, stack[index].color, stack[index].alpha);
  }
  return { color, topShape };
}

/** 取样列的上中下三点都在形状里才算垫在字下；只擦过一部分（细线、卡片边）的层跳过。 */
function columnCoverage(layer: PositionedElement, column: SampleColumn): ShapePointCoverage {
  if (layer.type !== 'shape') {
    // 照片、图表等只能按外接框判断是否压在这一列下面。
    const { x, y, w, h } = layer.position;
    const inside = (point: SlidePoint) => point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h;
    return inside(column.top) && inside(column.bottom) ? 'inside' : 'outside';
  }
  const coverages = [column.top, column.center, column.bottom].map((point) => shapeCoversPoint(layer, point));
  if (coverages.includes('unknown')) return 'unknown';
  return coverages.every((coverage) => coverage === 'inside') ? 'inside' : 'outside';
}

function samplePageBackground(
  slide: Pick<SlideInfo, 'backgroundPaint' | 'backgroundImage'>,
  slideSize: { width: number; height: number },
  point: SlidePoint,
): RgbColor | null {
  if (slide.backgroundImage === true) return null;
  const paint = slide.backgroundPaint;
  if (paint == null || paint.type === 'none') return null;
  const sampled = samplePaint(paint, { x: point.x / slideSize.width, y: point.y / slideSize.height });
  if (!sampled) return null;
  // 页面底的透明部分在放映时露出白纸。
  return mixRgb({ r: 255, g: 255, b: 255 }, sampled.color, sampled.alpha);
}

/**
 * 按 Canvas 规则在预乘透明度空间插值色标；端点外取端点色。
 * 颜色解析不了（导入稿可能带来不认识的写法）就返回 null，这一点按“不知道”处理，不猜颜色。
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
