import type { ShapeTextAutofitLayouts } from './text/shapeTextAutofitPptx';
import { createShapeTextAutofitPlan } from './text/shapeTextAutofitPptx';
/**
 * DeckAssembler
 *
 * Deck 组装器：合并多层编译器的输出为最终 PPTX
 * 支持 structured + freeform 混合 deck
 */

import { createPptxDocument } from './pptx/createPptxDocument.cjs';
import type { DeckSpec } from '@plugin/slides/shared';
import type {
  DeckAssembleOptions,
  FreeformCompilerPort,
  ImageSourceResolverPort,
  SlidesEngineLogger,
  StructuredCompilerPort,
  SvgGraphicAssetResolverPort,
  SvgGraphicFallbackRasterizerPort,
} from './types';
import { prefetchPptxImages } from './assets/imagePrefetch';
import { resolveImageSources } from './assets/imageSourceResolver';
import { resolveSvgGraphicAssets } from './assets/svgGraphicAssetResolver';
import { PptxPackageSanitizer } from './pptx/PptxPackageSanitizer';
import {
  createPptxPaintCompileContext,
  createPptxPaintPatchPlan,
} from './visual/pptxPaintPatchPlan';
import { initializePptxDocument } from './pptx/initializePptxDocument';
import type { ChartPptxPatch } from './chart/chartPptx';
import { createSvgGraphicPptxPlan } from './svgGraphic/pptx/svgGraphicPptxPlan';
import { SvgGraphicMaterializationError } from './svgGraphic/definitions/svgGraphicMaterializationError';
import {
  createFormulaPptxCompileContext,
  createFormulaPptxPatchPlan,
} from './mathFormula/pptx/formulaPptxPlan';

export class PreparedDeckAssembler {
  private readonly sanitizer = new PptxPackageSanitizer();

  constructor(
    private readonly structuredCompiler: StructuredCompilerPort,
    private readonly freeformCompiler: FreeformCompilerPort,
    private readonly imageSourceResolver?: ImageSourceResolverPort,
    private readonly logger?: SlidesEngineLogger,
    private readonly svgGraphicAssetResolver?: SvgGraphicAssetResolverPort,
    private readonly svgGraphicFallbackRasterizer?: SvgGraphicFallbackRasterizerPort,
  ) {}

  /** 组装完整 deck，支持 structured + freeform 混合 */
  async assemble(deckSpec: DeckSpec, options: DeckAssembleOptions & { readonly shapeTextAutofit: ShapeTextAutofitLayouts }): Promise<Buffer> {
    // 图片解析与 PPTX 内联是本次编译的物化步骤，不能改写作者源引用。
    // 否则仓库会把 data URI 当成新的 deck.js 语义持久化，破坏修订可读性。
    const materializedDeckSpec = structuredClone(deckSpec);
    if (this.imageSourceResolver) {
      await resolveImageSources(
        materializedDeckSpec,
        this.imageSourceResolver,
        options?.assetContext
      );
    }
    await prefetchPptxImages(materializedDeckSpec);
    return this.assemblePrepared(materializedDeckSpec, options);
  }

  /** Worker 已收到经过预算与来源校验的内联稿，可直接读取图片表里的字符串。 */
  async assemblePrepared(materializedDeckSpec: DeckSpec, options: DeckAssembleOptions & { readonly shapeTextAutofit: ShapeTextAutofitLayouts }): Promise<Buffer> {
    const svgAssets = this.svgGraphicAssetResolver
      ? await resolveSvgGraphicAssets(
        materializedDeckSpec,
        this.svgGraphicAssetResolver,
        options?.assetContext,
      )
      : new Map();

    const hasFreeform = materializedDeckSpec.slides.some(s => s.spec.type === 'freeform');
    const hasSvgGraphic = svgAssets.size > 0;
    const svgGraphicFallbackRasterizer = this.svgGraphicFallbackRasterizer;
    let svgGraphicPptxPlan: Awaited<ReturnType<typeof createSvgGraphicPptxPlan>> | undefined;
    if (hasSvgGraphic) {
      if (!svgGraphicFallbackRasterizer) {
        throw new SvgGraphicMaterializationError(
          'slides.svg.render_failed',
          'SVG Graphic fallback rasterizer is unavailable.',
        );
      }
      svgGraphicPptxPlan = await createSvgGraphicPptxPlan(
        materializedDeckSpec,
        svgAssets,
        svgGraphicFallbackRasterizer,
      );
    }
    const structuredSlideCount = materializedDeckSpec.slides.filter(
      slide => slide.spec.type === 'structured'
    ).length;
    const freeformSlideCount = materializedDeckSpec.slides.length - structuredSlideCount;

    this.logger?.debug('slides.assembly.started', {
      title: materializedDeckSpec.title,
      slideCount: materializedDeckSpec.slides.length,
      layout: materializedDeckSpec.layout ?? '16x9',
      hasFreeform,
      structuredSlideCount,
      freeformSlideCount,
    });

    if (!hasFreeform && !hasSvgGraphic && !options.shapeTextAutofit.some(layouts => layouts.length > 0)) {
      this.logger?.debug('slides.assembly.structured_started', {
        title: materializedDeckSpec.title,
        slideCount: materializedDeckSpec.slides.length,
      });
      const buffer = await this.structuredCompiler.compileDeck(materializedDeckSpec);
      this.logger?.debug('slides.assembly.structured_completed', {
        title: materializedDeckSpec.title,
        bufferBytes: buffer.length,
      });
      return buffer;
    }

    // 混合 deck：用同一个 PptxGenJS 实例按顺序编译
    const pptx = createPptxDocument();
    const paintPlan = createPptxPaintPatchPlan();
    const formulaPlan = createFormulaPptxPatchPlan();
    const shapeTextPlan = createShapeTextAutofitPlan();
    const chartPlan: ChartPptxPatch[] = [];
    initializePptxDocument(pptx, materializedDeckSpec);

    for (let slideIndex = 0; slideIndex < materializedDeckSpec.slides.length; slideIndex++) {
      const entry = materializedDeckSpec.slides[slideIndex];
      const paintContext = createPptxPaintCompileContext(paintPlan, slideIndex);
      if (entry.spec.type === 'structured') {
        this.structuredCompiler.compileSlide(
          pptx,
          entry.spec,
          materializedDeckSpec.theme,
          paintContext,
          svgGraphicPptxPlan?.createCompileContext(slideIndex + 1, svgAssets),
          createFormulaPptxCompileContext(formulaPlan, slideIndex),
          { plan: chartPlan, slideIndex },
          { plan: shapeTextPlan, slideIndex, layouts: options.shapeTextAutofit[slideIndex] },
        );
      } else if (entry.spec.type === 'freeform') {
        this.freeformCompiler.compileSlide(
          pptx,
          entry.spec,
          materializedDeckSpec.theme,
          paintContext,
          svgGraphicPptxPlan?.createCompileContext(slideIndex + 1, svgAssets),
          createFormulaPptxCompileContext(formulaPlan, slideIndex),
          { plan: shapeTextPlan, slideIndex, layouts: options.shapeTextAutofit[slideIndex] },
        );
      }
    }

    this.logger?.debug('slides.assembly.write_started', {
      title: materializedDeckSpec.title,
      slideCount: materializedDeckSpec.slides.length,
      structuredSlideCount,
      freeformSlideCount,
    });
    const zip = await pptx.write({ outputType: 'jszip' });
    this.logger?.debug('slides.assembly.write_completed', {
      title: materializedDeckSpec.title,
      packagePartCount: Object.keys(zip.files).length,
    });
    const sanitizedBuffer = await this.sanitizer.finishGeneratedPackage(zip, {
      paintPlan,
      declaredThemeFonts: materializedDeckSpec.theme?.fonts,
      svgGraphicFallbacks: svgGraphicPptxPlan?.fallbackEntries,
      formulaPlan,
      chartPlan,
      shapeTextPlan,
      markEastAsianRunLanguage: true,
      renumberObjectIds: true,
      dedupeMedia: true,
      onWarning: (warning) => this.logger?.warn(`slides.pptx.${warning.code}`, {
        slideNumber: warning.slideNumber,
        shapeId: warning.shapeId,
        message: warning.message,
      }),
    });
    this.logger?.debug('slides.assembly.completed', {
      title: materializedDeckSpec.title,
      sanitizedBufferBytes: sanitizedBuffer.length,
    });
    return sanitizedBuffer;
  }
}
