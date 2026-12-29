/**
 * FreeformCompiler
 *
 * 第二层编译器：将 FreeformSlideSpec 编译为 PPTX
 * 使用 PptxGenJS 生成原生 PowerPoint 对象，支持 text/shape/image/group
 */

import PptxGenJS from 'pptxgenjs';
import type {
  Box,
  FreeformElement,
  FreeformGroupElement,
  FreeformImageElement,
  FreeformSlideSpec,
  Paint,
  ThemeSpec,
} from '@plugin/slides/shared';
import {
  mapPosition,
} from './visual/presentationVisualDefaults';
import { resolveImageAsset, toPptxImageSource } from './assets/imageAssetResolver';
import { buildPptxImageProps } from './assets/pptxImageProps';
import { applyFreeformTransform, buildFreeformGroupTransform, IDENTITY_FREEFORM_TRANSFORM, type FreeformTransform } from './shared/freeformTransform';
import { addGeneratedShape } from './shape/addGeneratedShape';
import { addGeneratedText } from './text/addGeneratedText';
import {
  mapPaintToPptxFill,
  requiresNativePptxPaintPatch,
} from './visual/pptxPaintCompileAdapter';
import {
  registerPptxBackgroundPaint,
  type PptxPaintCompileContext,
} from './visual/pptxPaintPatchPlan';
import { buildSvgGraphicImageProps } from './svgGraphic/rendering/svgGraphicPptx';
import type { SvgGraphicCompileContext } from './types';
import {
  type FormulaPptxCompileContext,
} from './mathFormula/pptx/formulaPptxPlan';

import type { ShapeTextAutofitContext } from './text/shapeTextAutofitPptx';

export class FreeformPptxCompiler {

  /** 编译单页到已有 pptx 实例 */
  compileSlide(
    pptx: unknown,
    spec: FreeformSlideSpec,
    _theme?: ThemeSpec,
    paintContext?: PptxPaintCompileContext,
    svgGraphicContext?: SvgGraphicCompileContext,
    formulaContext?: FormulaPptxCompileContext,
    shapeTextContext?: ShapeTextAutofitContext,
  ): void {
    const inst = pptx as PptxGenJS;
    const slide = inst.addSlide();

    if (spec.background) {
      if (spec.background.image) {
        slide.background = toPptxImageSource(resolveImageAsset(spec.background.image));
      } else {
        const paint = resolveBackgroundPaint(spec.background);
        if (paint) {
          slide.background = mapPaintToPptxFill(paint);
          if (paintContext && requiresNativePptxPaintPatch(paint)) {
            registerPptxBackgroundPaint(paintContext, paint);
          }
        }
      }
    }

    for (const el of spec.elements) {
      this.compileElement(
        slide,
        el,
        IDENTITY_FREEFORM_TRANSFORM,
        paintContext,
        svgGraphicContext,
        formulaContext,
        shapeTextContext,
      );
    }

    if (spec.notes) {
      slide.addNotes(spec.notes);
    }
  }

  private compileElement(
    slide: PptxGenJS.Slide,
    el: FreeformElement,
    transform: FreeformTransform = IDENTITY_FREEFORM_TRANSFORM,
    paintContext?: PptxPaintCompileContext,
    svgGraphicContext?: SvgGraphicCompileContext,
    formulaContext?: FormulaPptxCompileContext,
    shapeTextContext?: ShapeTextAutofitContext,
  ): void {
    switch (el.type) {
      case 'text':
        addGeneratedText(slide, el, this.applyTransform(el.position, transform), formulaContext, paintContext);
        break;
      case 'shape':
        addGeneratedShape(slide, el, this.applyTransform(el.position, transform), paintContext, shapeTextContext);
        break;
      case 'image':
        this.addImage(slide, el, transform, paintContext);
        break;
      case 'svgGraphic':
        if (!svgGraphicContext) {
          throw new Error('Freeform SVG Graphic compilation requires materialized content.');
        }
        slide.addImage(buildSvgGraphicImageProps(
          el,
          this.applyTransform(el.position, transform),
          svgGraphicContext,
        ));
        break;
      case 'formula':
        if (!formulaContext) {
          throw new Error('Freeform Formula compilation requires a formula context.');
        }
        this.addFormula(slide, el, transform, formulaContext);
        break;
      case 'group':
        this.addGroup(slide, el, transform, paintContext, svgGraphicContext, formulaContext, shapeTextContext);
        break;
    }
  }

  private addFormula(
    slide: PptxGenJS.Slide,
    el: Extract<FreeformElement, { type: 'formula' }>,
    transform: FreeformTransform,
    formulaContext: FormulaPptxCompileContext,
  ): void {
    const position = this.applyTransform(el.position, transform);
    const entry = formulaContext.register(el.source, position);
    slide.addText(entry.placeholderToken, {
      ...mapPosition(position),
      objectName: entry.objectName,
      fontFace: 'Cambria Math',
      fontSize: el.source.fontSize,
      color: el.source.color.slice(1),
      margin: 0,
    });
  }

  private addImage(
    slide: PptxGenJS.Slide,
    el: FreeformImageElement,
    transform: FreeformTransform,
    paintContext?: PptxPaintCompileContext,
  ): void {
    if (!el.src) return;
    slide.addImage(buildPptxImageProps({ ...el, src: el.src }, this.applyTransform(el.position, transform), paintContext));
  }

  private addGroup(
    slide: PptxGenJS.Slide,
    el: FreeformGroupElement,
    transform: FreeformTransform,
    paintContext?: PptxPaintCompileContext,
    svgGraphicContext?: SvgGraphicCompileContext,
    formulaContext?: FormulaPptxCompileContext,
    shapeTextContext?: ShapeTextAutofitContext,
  ): void {
    if (!el.children?.length) return;

    const groupTransform = buildFreeformGroupTransform(el, transform, quantizePptxBox);
    for (const child of el.children) {
      this.compileElement(
        slide,
        child,
        groupTransform,
        paintContext,
        svgGraphicContext,
        formulaContext,
        shapeTextContext,
      );
    }
  }

  private applyTransform(box: Box, transform: FreeformTransform): Box {
    return quantizePptxBox(applyFreeformTransform(box, transform));
  }
}

function resolveBackgroundPaint(
  background: NonNullable<FreeformSlideSpec['background']>,
): Paint | undefined {
  return background.paint
    ?? background.gradient
    ?? (background.color ? { type: 'solid', color: background.color } : undefined);
}

/** 保留旧 PPTX 输出的量化时点；测量与 patch 路径继续使用完整精度。 */
function quantizePptxBox(box: Box): Box {
  const r3 = (value: number): number => Math.round(value * 1000) / 1000;
  return { x: r3(box.x), y: r3(box.y), w: r3(box.w), h: r3(box.h) };
}
