import { CanvasTextGenerator, TextStyle, type TextStyleFontWeight } from 'pixi.js';
import type { CanvasIdentityTextStyle } from './definitions/canvasIdentityText';

// 栅格与截短测量必须读同一份字样，否则截短后的标题会比实际画出来的宽或窄。
const fonts: Readonly<
  Record<CanvasIdentityTextStyle, { readonly size: number; readonly weight: TextStyleFontWeight }>
> = {
  card: { size: 15, weight: 'normal' },
  section: { size: 14, weight: '600' },
};
const styles: Readonly<Record<CanvasIdentityTextStyle, TextStyle>> = {
  card: createStyle('card'),
  section: createStyle('section'),
};
function createStyle(kind: CanvasIdentityTextStyle): TextStyle {
  return new TextStyle({
    fill: 0xffffff,
    fontFamily: 'system-ui',
    fontSize: fonts[kind].size,
    fontWeight: fonts[kind].weight,
    wordWrap: false,
  });
}

/** 按字样测量整串宽度；每种字样一个固定 font 的上下文，避免逐次改 font 触发重新解析。 */
export function createCanvasIdentityTextMeasure(): (
  style: CanvasIdentityTextStyle,
  text: string
) => number {
  const contexts = {
    card: createMeasureContext('card'),
    section: createMeasureContext('section'),
  };
  return (style, text) => contexts[style].measureText(text).width;
}
function createMeasureContext(kind: CanvasIdentityTextStyle): CanvasRenderingContext2D {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw new Error('canvas_2d_unavailable');
  context.font = `${fonts[kind].weight} ${fonts[kind].size}px system-ui`;
  return context;
}

/**
 * 只隔离固定8.22的root公开导出。Generator虽有@internal标记，仍由Pixi Text自身使用；
 * 不复制其字形/基线/ceil规则，升级时必须重过整串中文、RTL、emoji像素对照。
 */
export function withCanvasIdentityTextRaster<T>(
  text: string,
  style: CanvasIdentityTextStyle,
  resolution: number,
  consume: (raster: {
    readonly canvas: HTMLCanvasElement | OffscreenCanvas;
    readonly width: number;
    readonly height: number;
  }) => T
): T {
  const generated = CanvasTextGenerator.getCanvasAndContext({
    text,
    style: styles[style],
    resolution,
  });
  try {
    const canvas = generated.canvasAndContext.canvas;
    if (!(canvas instanceof HTMLCanvasElement) && !(canvas instanceof OffscreenCanvas))
      throw new Error('canvas_identity_native_source_required');
    // frame是Generator复用的临时对象；同步复制尺寸，借来的canvas绝不成为atlas的resource。
    return consume({ canvas, width: generated.frame.width, height: generated.frame.height });
  } finally {
    CanvasTextGenerator.returnCanvasAndContext(generated.canvasAndContext);
  }
}
