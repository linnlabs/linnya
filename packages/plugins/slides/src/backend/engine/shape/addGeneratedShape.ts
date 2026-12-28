import type PptxGenJS from 'pptxgenjs';
import type { Box, FreeformShapeElement, Paint } from '@plugin/slides/shared';
import {
  mapPosition, mapShapeShadowToProps, mapTextParagraphStyleToProps, mapTextRunStyleToProps, resolveShapeTextLayout,
} from '../visual/presentationVisualDefaults';
import { addPptxCustomGeometryShape, addPptxShapeText, resolvePptxShapeGeometry } from './pptxShapeGeometryAdapter';
import { resolveGeneratedPptxTextLayoutOptions } from '../text/textLayoutPptxOptions';
import { splitPptxRunsIntoParagraphs } from '../text/pptxRichTextParagraphs';
import { mapBoxPaint, resolveBorderPaint, mapPaintToPptxFill, requiresNativePptxPaintPatch } from '../visual/pptxPaintCompileAdapter';
import { registerPptxShapePaint, type PptxPaintCompileContext } from '../visual/pptxPaintPatchPlan';
import { registerShapeTextAutofit, type ShapeTextAutofitContext } from '../text/shapeTextAutofitPptx';

export function addGeneratedShape(
  slide: PptxGenJS.Slide,
  el: FreeformShapeElement,
  position: Box,
  paintContext?: PptxPaintCompileContext,
  shapeTextContext?: ShapeTextAutofitContext,
): void {
  const geometry = resolvePptxShapeGeometry(el.geometry, position);
  const opts: PptxGenJS.ShapeProps = {
    ...mapPosition(position),
  };
  if (geometry.points) opts.points = geometry.points;

  const paint = el.style ? resolveShapePaint(el.style) : undefined;
  const strokePaint = resolveBorderPaint(el.style?.border);
  Object.assign(opts, mapBoxPaint(el.style, paint));
  const patchFill = requiresNativePptxPaintPatch(paint) ? paint : undefined;
  const patchStroke = requiresNativePptxPaintPatch(strokePaint) ? strokePaint : undefined;
  if (paintContext && (patchFill || (el.style?.border && patchStroke))) {
    opts.objectName = registerPptxShapePaint(paintContext, {
      fill: patchFill,
      fillOpacity: patchFill ? el.style?.opacity : undefined,
      stroke: el.style?.border && patchStroke
        ? {
            paint: patchStroke,
            width: el.style.border.width,
            dash: el.style.border.dash,
          }
        : undefined,
    });
  }
  if (el.style?.borderRadius != null) opts.rectRadius = el.style.borderRadius;
  if (el.style?.shadow) opts.shadow = mapShapeShadowToProps(el.style.shadow);
  if (el.style?.rotate != null) opts.rotate = el.style.rotate;
  if (el.style?.opacity != null) {
    const effectivePaint = paint ?? { type: 'solid' as const, color: '#FFFFFF' };
    opts.fill = mapPaintToPptxFill(effectivePaint, el.style.opacity);
    if (!el.style.border) {
      opts.line = {
        color: 'FFFFFF',
        transparency: 100,
        width: 0,
      };
    }
  }

  const shapeText = typeof el.content === 'string'
    ? el.content
    : el.content?.map((run) => run.text).join('') ?? '';
  if (shapeText.length > 0) {
    const rotated = el.style?.rotate != null;
    const textLayout = resolveShapeTextLayout(el.position, shapeText, el.style, rotated);
    const textOptions: Omit<PptxGenJS.TextPropsOptions, 'shape'> = {
      ...opts,
      ...mapTextParagraphStyleToProps(el.style),
      align: textLayout.align,
      fontSize: textLayout.fontSize,
      // 形状的纵向锚点由 resolveShapeTextLayout 决定，经同一布局合同写出。
      ...resolveGeneratedPptxTextLayoutOptions(
        el.position,
        'shrink-text',
        'shape-inner-text',
        { padding: textLayout.paddingInches, verticalAlign: textLayout.valign },
      ),
    };
    const content = typeof el.content === 'string'
      ? el.content
      : splitPptxRunsIntoParagraphs((el.content ?? []).map((run): PptxGenJS.TextProps => ({
        text: run.text,
        options: mapTextRunStyleToProps(run.style),
      })));
    if (shapeTextContext) {
      textOptions.objectName = registerShapeTextAutofit(
        shapeTextContext, opts.objectName,
      );
    }
    addPptxShapeText(slide, content, geometry, textOptions);
  } else {
    if (geometry.shapeName === 'custGeom') {
      addPptxCustomGeometryShape(slide, opts);
    } else {
      slide.addShape(geometry.shapeName, opts);
    }
  }
}

function resolveShapePaint(style: NonNullable<FreeformShapeElement['style']>): Paint | undefined {
  return style.paint
    ?? style.gradient
    ?? (style.fill ? { type: 'solid', color: style.fill } : undefined);
}
