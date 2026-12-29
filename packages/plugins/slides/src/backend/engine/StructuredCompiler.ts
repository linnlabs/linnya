/**
 * StructuredCompiler
 *
 * 第一层编译器：将 StructuredSlideSpec 编译为 PPTX
 * 使用 PptxGenJS 生成原生 PowerPoint 对象
 */

import type PptxGenJS from 'pptxgenjs';
import type { ShapeTextAutofitContext } from './text/shapeTextAutofitPptx';
import { createPptxDocument } from './pptx/createPptxDocument.cjs';
import type {
  DeckSpec,
  Paint,
  StructuredElement,
  StructuredSlideSpec,
  ThemeSpec,
} from '@plugin/slides/shared';
import {
  mapPosition,
  mapTextParagraphStyleToProps,
  stripHash,
} from './visual/presentationVisualDefaults';
import {
  resolveGeneratedTable,
  resolveTablePageColor,
} from './table';
import { resolveImageAsset, toPptxImageSource } from './assets/imageAssetResolver';
import { buildPptxImageProps } from './assets/pptxImageProps';
import { PptxPackageSanitizer } from './pptx/PptxPackageSanitizer';
import { addGeneratedShape } from './shape/addGeneratedShape';
import { addGeneratedText } from './text/addGeneratedText';
import { resolveGeneratedPptxTextLayoutOptions } from './text/textLayoutPptxOptions';
import {
  mapPaintToPptxFill,
  requiresNativePptxPaintPatch,
} from './visual/pptxPaintCompileAdapter';
import {
  createPptxPaintCompileContext,
  createPptxPaintPatchPlan,
  registerPptxBackgroundPaint,
  type PptxPaintCompileContext,
} from './visual/pptxPaintPatchPlan';
import { initializePptxDocument } from './pptx/initializePptxDocument';
import { addNativeChart, type ChartPptxContext, type ChartPptxPatch } from './chart/chartPptx';
import { buildSvgGraphicImageProps } from './svgGraphic/rendering/svgGraphicPptx';
import type { SvgGraphicCompileContext } from './types';
import {
  createFormulaPptxCompileContext,
  createFormulaPptxPatchPlan,
  type FormulaPptxCompileContext,
} from './mathFormula/pptx/formulaPptxPlan';

// ─── 编译器 ─────────────────────────────────────────────────────────────────

export class StructuredCompiler {
  private readonly sanitizer = new PptxPackageSanitizer();

  /** 编译单页 */
  compileSlide(
    pptx: unknown,
    spec: StructuredSlideSpec,
    theme?: ThemeSpec,
    paintContext?: PptxPaintCompileContext,
    svgGraphicContext?: SvgGraphicCompileContext,
    formulaContext?: FormulaPptxCompileContext,
    chartContext?: ChartPptxContext,
    shapeTextContext?: ShapeTextAutofitContext,
  ): void {
    const inst = pptx as PptxGenJS;
    const slide = inst.addSlide();

    // 背景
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

    // 元素
    const pageColor = resolveTablePageColor(spec.background);
    for (const el of spec.elements) {
      this.compileElement(slide, el, inst, theme, paintContext, svgGraphicContext, formulaContext, chartContext, pageColor, shapeTextContext);
    }

    // 演讲者备注
    if (spec.notes) {
      slide.addNotes(spec.notes);
    }
  }

  /** 编译完整 deck */
  async compileDeck(deckSpec: DeckSpec): Promise<Buffer> {
    const pptx = createPptxDocument();
    initializePptxDocument(pptx, deckSpec);

    const paintPlan = createPptxPaintPatchPlan();
    const formulaPlan = createFormulaPptxPatchPlan();
    const chartPlan: ChartPptxPatch[] = [];
    for (let slideIndex = 0; slideIndex < deckSpec.slides.length; slideIndex++) {
      const entry = deckSpec.slides[slideIndex];
      if (entry.spec.type !== 'structured') {
        throw new Error(
          'Freeform slides are not supported by StructuredCompiler. Use DeckAssembler to validate deck composition.',
        );
      }
      this.compileSlide(
        pptx,
        entry.spec,
        deckSpec.theme,
        createPptxPaintCompileContext(paintPlan, slideIndex),
        undefined,
        createFormulaPptxCompileContext(formulaPlan, slideIndex),
        { plan: chartPlan, slideIndex },
      );
    }

    const zip = await pptx.write({ outputType: 'jszip' });
    return this.sanitizer.finishGeneratedPackage(zip, {
      paintPlan,
      formulaPlan,
      chartPlan,
      declaredThemeFonts: deckSpec.theme?.fonts,
      markEastAsianRunLanguage: true,
      renumberObjectIds: true,
      dedupeMedia: true,
    });
  }

  // ─── 私有：元素分发 ───────────────────────────────────────────────────────

  private compileElement(
    slide: PptxGenJS.Slide,
    el: StructuredElement,
    pptx: PptxGenJS,
    theme?: ThemeSpec,
    paintContext?: PptxPaintCompileContext,
    svgGraphicContext?: SvgGraphicCompileContext,
    formulaContext?: FormulaPptxCompileContext,
    chartContext?: ChartPptxContext,
    pageColor?: string,
    shapeTextContext?: ShapeTextAutofitContext,
  ): void {
    switch (el.type) {
      case 'title':
        this.addTitle(slide, el);
        break;
      case 'text':
        addGeneratedText(slide, el, el.position, formulaContext, paintContext);
        break;
      case 'bulletList':
        this.addBulletList(slide, el);
        break;
      case 'numberedList':
        this.addNumberedList(slide, el);
        break;
      case 'chart':
        addNativeChart(slide, el, theme, chartContext);
        break;
      case 'table':
        this.addTable(slide, el, theme, pageColor);
        break;
      case 'image':
        this.addImage(slide, el, paintContext);
        break;
      case 'svgGraphic':
        if (!svgGraphicContext) {
          throw new Error('Structured SVG Graphic compilation requires materialized content.');
        }
        slide.addImage(buildSvgGraphicImageProps(el, el.position, svgGraphicContext));
        break;
      case 'formula':
        if (!formulaContext) {
          throw new Error('Structured Formula compilation requires a formula context.');
        }
        this.addFormula(slide, el, formulaContext);
        break;
      case 'shape':
        addGeneratedShape(slide, { ...el, content: el.text }, el.position, paintContext, shapeTextContext);
        break;
    }
  }

  private addFormula(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'formula' }>,
    formulaContext: FormulaPptxCompileContext,
  ): void {
    const entry = formulaContext.register(el.source, el.position);
    slide.addText(entry.placeholderToken, {
      ...mapPosition(el.position),
      objectName: entry.objectName,
      fontFace: 'Cambria Math',
      fontSize: el.source.fontSize,
      color: el.source.color.slice(1),
      margin: 0,
    });
  }

  // ─── 私有：各元素编译 ─────────────────────────────────────────────────────

  private addTitle(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'title' }>,
  ): void {
    const opts: PptxGenJS.TextPropsOptions = {
      ...mapPosition(el.position),
      ...mapTextParagraphStyleToProps(el.style),
      ...resolveGeneratedPptxTextLayoutOptions(
        el.position,
        'resize-shape',
        'title-textbox',
        { padding: el.textPadding, wrap: el.textWrap, verticalAlign: el.style?.valign },
      ),
    };
    // title 默认加粗、字号 24
    if (opts.bold == null) opts.bold = true;
    if (opts.fontSize == null) opts.fontSize = 24;
    slide.addText(el.content, opts);
  }

  private addBulletList(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'bulletList' }>,
  ): void {
    const textProps: PptxGenJS.TextProps[] = el.items.map((item) => ({
      text: item.text,
      options: {
        bullet: true,
        indentLevel: item.level ?? 0,
        ...mapTextParagraphStyleToProps(el.style),
      } as PptxGenJS.TextPropsOptions,
    }));
    slide.addText(textProps, {
      ...mapPosition(el.position),
      // 列表条目的 run 选项不能承载 bodyPr 锚点，必须在容器层写出。
      ...resolveGeneratedPptxTextLayoutOptions(
        el.position,
        'resize-shape',
        'bullet-textbox',
        { verticalAlign: el.style?.valign },
      ),
    } as PptxGenJS.TextPropsOptions);
  }

  private addNumberedList(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'numberedList' }>,
  ): void {
    const textProps: PptxGenJS.TextProps[] = el.items.map((item) => ({
      text: item.text,
      options: {
        bullet: { type: 'number' },
        indentLevel: item.level ?? 0,
        ...mapTextParagraphStyleToProps(el.style),
      } as PptxGenJS.TextPropsOptions,
    }));
    slide.addText(textProps, {
      ...mapPosition(el.position),
      // 列表条目的 run 选项不能承载 bodyPr 锚点，必须在容器层写出。
      ...resolveGeneratedPptxTextLayoutOptions(
        el.position,
        'resize-shape',
        'bullet-textbox',
        { verticalAlign: el.style?.valign },
      ),
    } as PptxGenJS.TextPropsOptions);
  }

  private addTable(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'table' }>,
    theme: ThemeSpec | undefined,
    pageColor: string | undefined,
  ): void {
    const layout = resolveGeneratedTable(el, el.position, theme?.colors, pageColor);
    // 原生行保留被上方合并格完全覆盖的空行。跨列占位由 SDK 写入，不能再补一次空格。
    const rows: PptxGenJS.TableRow[] = Array.from({ length: el.rows.length + (el.headers?.length ? 1 : 0) }, () => []);
    const margin: [number, number, number, number] = [layout.padding.y, layout.padding.x, layout.padding.y, layout.padding.x];
    for (const { row, cell, fill, style } of layout.cells) {
      rows[row].push({
        text: cell.text,
        options: {
          ...mapTextParagraphStyleToProps(style),
          fill: { color: stripHash(fill, 'table.fill') },
          margin, colspan: cell.colspan, rowspan: cell.rowspan,
        },
      });
    }

    // PptxGenJS 类型上 TableProps 未包含 fit（fit 在 TextPropsOptions）；运行时表格 opt 会下发到单元格文本体，库会读取 options.fit
    const tableOpts: PptxGenJS.TableProps & Pick<PptxGenJS.TextPropsOptions, 'fit'> = {
      ...mapPosition(el.position),
      fontSize: layout.fontSize,
      margin,
      fit: 'shrink',
      ...el.options,
      colW: layout.columns,
      rowH: layout.rows,
      ...(el.border ? { border: mapTableBorderToPptx(el.border) } : {}),
    };

    slide.addTable(rows, tableOpts);
  }

  private addImage(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'image' }>,
    paintContext?: PptxPaintCompileContext,
  ): void {
    slide.addImage(buildPptxImageProps(el, el.position, paintContext));
  }


}

function mapTableBorderToPptx(
  border: NonNullable<Extract<StructuredElement, { type: 'table' }>['border']>,
): PptxGenJS.BorderProps {
  const paint = border.paint;
  if (!paint || paint.type !== 'solid') {
    throw new Error('Table.border 目前只支持纯色描边。');
  }
  return {
    color: stripHash(paint.color, 'table.border.color'),
    pt: border.width,
    type: border.dash === 'dash' ? 'dash' : 'solid',
  };
}

function resolveBackgroundPaint(
  background: NonNullable<StructuredSlideSpec['background']>,
): Paint | undefined {
  return background.paint
    ?? background.gradient
    ?? (background.color ? { type: 'solid', color: background.color } : undefined);
}
