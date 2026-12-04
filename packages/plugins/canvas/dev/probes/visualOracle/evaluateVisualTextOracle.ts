import type { VisualImage, VisualTextLayout } from './definitions';
import { compareVisualTextLayout } from './compareVisualTextLayout';
import { compareVisualTextPixels } from './compareVisualTextPixels';

export function evaluateVisualTextOracle(input: { reference: VisualImage; raster: VisualImage; pixi: VisualImage;
  layout: { reference: VisualTextLayout; rasters: readonly VisualTextLayout[] };
  /** 穿过正文的连线中心（CSS px，相对比较区顶边）；给出时 Pixi 的正文外检查跳过这条线上下各 1 CSS px。 */
  ghostY?: number }) {
  const layouts = input.layout.rasters.map(source => compareVisualTextLayout(input.layout.reference, source));
  const raster = compareVisualTextPixels(input.reference, input.raster, input.layout.reference);
  const dpr = input.layout.reference.dpr;
  const ghostBand = input.ghostY === undefined ? undefined : { top: Math.floor((input.ghostY - 1) * dpr), bottom: Math.ceil((input.ghostY + 1) * dpr) };
  const pixi = compareVisualTextPixels(input.reference, input.pixi, input.layout.reference, { pixi: true, ghostBand });
  return { pass: layouts.length > 0 && layouts.every(layout => layout.pass) && raster.pass && pixi.pass, layouts, raster, pixi };
}
