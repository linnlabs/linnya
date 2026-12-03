/**
 * StructuredCompiler
 *
 * 第一层编译器：将 StructuredSlideSpec 编译为 PPTX
 * 使用 PptxGenJS 生成原生 PowerPoint 对象
 */

import type PptxGenJS from 'pptxgenjs';
import { createPptxDocument } from './pptx/createPptxDocument.cjs';
import type {
  DeckSpec,
  Paint,
  StructuredElement,
  StructuredSlideSpec,
  TableCell as DomainTableCell,
  ThemeSpec,
} from '@plugin/slides/shared';
import {
  mapPosition,
  mapShapeShadowToProps,
  mapTextParagraphStyleToProps,
  resolveShapeTextLayout,
  stripHash,
} from './visual/presentationVisualDefaults';
import {
  resolveGeneratedTableLayout,
  resolveTableDefaultFills,
  resolveTablePageColor,
  resolveTableTextColor,
  scaleTableFontSize,
} from './table';
import { resolveImageAsset, toPptxImageSource } from './assets/imageAssetResolver';
import { buildPptxImageProps } from './assets/pptxImageProps';
import { PptxPackageSanitizer } from './pptx/PptxPackageSanitizer';
import {
  addPptxCustomGeometryShape,
  addPptxShapeText,
  resolvePptxShapeGeometry,
} from './shape/pptxShapeGeometryAdapter';
import { resolveGeneratedPptxTextLayoutOptions } from './text/textLayoutPptxOptions';
import { splitPptxRunsIntoParagraphs } from './text/pptxRichTextParagraphs';
import {
  mapPaintToPptxFill,
  mapStrokePaintToPptxLine,
  requiresNativePptxPaintPatch,
} from './visual/pptxPaintCompileAdapter';
import {
  createPptxPaintCompileContext,
  createPptxPaintPatchPlan,
  registerPptxBackgroundPaint,
  registerPptxShapePaint,
  resolveTextEffectsObjectName,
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
      this.compileElement(slide, el, inst, theme, paintContext, svgGraphicContext, formulaContext, chartContext, pageColor);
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
  ): void {
    switch (el.type) {
      case 'title':
        this.addTitle(slide, el);
        break;
      case 'text':
        this.addText(slide, el, formulaContext, paintContext);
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
        this.addShape(slide, el, paintContext);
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

  private addText(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'text' }>,
    formulaContext?: FormulaPptxCompileContext,
    paintContext?: PptxPaintCompileContext,
  ): void {
    const effectsObjectName = resolveTextEffectsObjectName(el, paintContext);
    const baseOptions: PptxGenJS.TextPropsOptions = {
      ...mapPosition(el.position),
      ...mapTextParagraphStyleToProps(el.style),
      ...resolveGeneratedPptxTextLayoutOptions(
        el.position,
        'resize-shape',
        'plain-textbox',
        { padding: el.textPadding, wrap: el.textWrap, verticalAlign: el.style?.valign },
      ),
      ...(effectsObjectName ? { objectName: effectsObjectName } : {}),
    };
    if (typeof el.content === 'string') {
      slide.addText(el.content, baseOptions);
      return;
    }
    if (!el.content.some((run) => 'formula' in run)) {
      slide.addText(splitPptxRunsIntoParagraphs(el.content.map((run) => ({
        text: 'text' in run ? run.text : '',
        options: 'text' in run ? mapTextParagraphStyleToProps(run.style) : {},
      }))), baseOptions);
      return;
    }
    if (!formulaContext) {
      throw new Error('Inline Formula compilation requires a formula context.');
    }
    const textBox = formulaContext.createInlineTextBox(el.position);
    const runs: PptxGenJS.TextProps[] = el.content.map((run) => {
      if ('text' in run) {
        return { text: run.text, options: mapTextParagraphStyleToProps(run.style) };
      }
      const entry = textBox.register(run.formula);
      return {
        text: entry.placeholderToken,
        options: {
          fontFace: 'Cambria Math',
          fontSize: run.formula.fontSize,
          color: run.formula.color.slice(1),
        },
      };
    });
    slide.addText(splitPptxRunsIntoParagraphs(runs), { ...baseOptions, objectName: textBox.objectName });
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
    const colors = theme?.colors;
    const fills = resolveTableDefaultFills(colors, pageColor);
    const layout = resolveGeneratedTableLayout({
      width: el.position.w, height: el.position.h, headers: el.headers, rows: el.rows,
      fontSize: typeof el.options?.fontSize === 'number' ? el.options.fontSize : undefined,
      columnWidths: el.columnWidths,
      cellPadding: el.cellPadding,
    });
    const baseFontSize = layout.fontSize;
    // PptxGenJS 边距顺序为 [上, 右, 下, 左]，首项小于 1 时按英寸读取（准入已把边距限制在 0.5 英寸内）。
    const margin: [number, number, number, number] = [layout.padding.y, layout.padding.x, layout.padding.y, layout.padding.x];
    const rows: PptxGenJS.TableRow[] = [];

    // 表头与正文的默认底色跟主题走，与 RenderModel 用同一个 resolveTableDefaultFills。
    if (el.headers && el.headers.length > 0) {
      rows.push(
        el.headers.map((h) => ({
          text: h,
          options: {
            bold: true,
            color: stripHash(resolveTableTextColor(fills.header, colors), 'table.headerColor'),
            fill: { color: stripHash(fills.header, 'table.headerFill') },
            fontSize: layout.headerFontSize,
            margin,
            fit: 'shrink',
          },
        } as PptxGenJS.TableCell)),
      );
    }

    // 数据行
    for (const row of el.rows) {
      rows.push(row.map((cell) => this.mapTableCell(cell, { fontSize: baseFontSize, fontScale: layout.fontScale, margin, fill: fills.body, colors })));
    }

    // PptxGenJS 类型上 TableProps 未包含 fit（fit 在 TextPropsOptions）；运行时表格 opt 会下发到单元格文本体，库会读取 options.fit
    const tableOpts: PptxGenJS.TableProps & Pick<PptxGenJS.TextPropsOptions, 'fit'> = {
      ...mapPosition(el.position),
      fontSize: baseFontSize,
      margin,
      fit: 'shrink',
      valign: 'middle',
      ...(el.options as PptxGenJS.TableProps | undefined),
      colW: layout.columns,
      rowH: layout.rows,
      ...(el.border ? { border: mapTableBorderToPptx(el.border) } : {}),
    };

    slide.addTable(rows, tableOpts);
  }

  private mapTableCell(
    cell: DomainTableCell,
    defaults: { fontSize: number; fontScale: number; margin: [number, number, number, number]; fill: string; colors: Readonly<Record<string, string>> | undefined },
  ): PptxGenJS.TableCell {
    const opts: PptxGenJS.TableCellProps = {
      ...mapTextParagraphStyleToProps(cell.style),
      fontSize: cell.style?.fontSize != null ? scaleTableFontSize(cell.style.fontSize, defaults.fontScale) : defaults.fontSize,
      margin: defaults.margin,
    };
    const fill = cell.fill ?? defaults.fill;
    opts.fill = { color: stripHash(fill, 'table.fill') };
    if (!cell.style?.color) opts.color = stripHash(resolveTableTextColor(fill, defaults.colors), 'table.color');
    if (cell.colspan != null) opts.colspan = cell.colspan;
    if (cell.rowspan != null) opts.rowspan = cell.rowspan;
    return { text: cell.text, options: opts };
  }

  private addImage(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'image' }>,
    paintContext?: PptxPaintCompileContext,
  ): void {
    slide.addImage(buildPptxImageProps(el, el.position, paintContext));
  }

  private addShape(
    slide: PptxGenJS.Slide,
    el: Extract<StructuredElement, { type: 'shape' }>,
    paintContext?: PptxPaintCompileContext,
  ): void {
    const shapeOpts: PptxGenJS.ShapeProps = {
      ...mapPosition(el.position),
    };

    if (el.style) {
      const paint = resolveShapePaint(el.style);
      const strokePaint = el.style.border
        ? el.style.border.paint
          ?? (el.style.border.color ? { type: 'solid' as const, color: el.style.border.color } : undefined)
        : undefined;
      if (paint) shapeOpts.fill = mapPaintToPptxFill(paint, el.style.opacity);
      if (el.style.border && strokePaint) {
        shapeOpts.line = mapStrokePaintToPptxLine(
          strokePaint,
          el.style.border.width,
          el.style.border.dash,
        );
      }
      const patchFill = requiresNativePptxPaintPatch(paint) ? paint : undefined;
      const patchStroke = requiresNativePptxPaintPatch(strokePaint) ? strokePaint : undefined;
      if (paintContext && (patchFill || (el.style.border && patchStroke))) {
        shapeOpts.objectName = registerPptxShapePaint(paintContext, {
          fill: patchFill,
          fillOpacity: patchFill ? el.style.opacity : undefined,
          stroke: el.style.border && patchStroke
            ? {
                paint: patchStroke,
                width: el.style.border.width,
                dash: el.style.border.dash,
              }
            : undefined,
        });
      }
      if (el.style.borderRadius != null) shapeOpts.rectRadius = el.style.borderRadius;
      if (el.style.shadow) shapeOpts.shadow = mapShapeShadowToProps(el.style.shadow);
      if (el.style.rotate != null) shapeOpts.rotate = el.style.rotate;
      if (el.style.opacity != null) {
        const effectivePaint = paint ?? { type: 'solid' as const, color: '#FFFFFF' };
        shapeOpts.fill = mapPaintToPptxFill(effectivePaint, el.style.opacity);
        if (!el.style.border) {
          shapeOpts.line = {
            color: stripHash('#FFFFFF', 'line.color'),
            transparency: 100,
            width: 0,
          };
        }
      }
    }

    const geometry = resolvePptxShapeGeometry(el.geometry, el.position);
    const shapeName = geometry.shapeName;
    if (geometry.points) shapeOpts.points = geometry.points;
    const rotated = el.style?.rotate != null;

    if (el.text && shapeName !== ('line' as PptxGenJS.SHAPE_NAME)) {
      const textLayout = resolveShapeTextLayout(el.position, el.text, undefined, rotated);
      const textOptions: Omit<PptxGenJS.TextPropsOptions, 'shape'> = {
        ...shapeOpts,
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
      addPptxShapeText(slide, el.text, geometry, textOptions);
      return;
    }

    if (shapeName === 'custGeom') {
      addPptxCustomGeometryShape(slide, shapeOpts);
    } else {
      slide.addShape(shapeName, shapeOpts);
    }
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

function resolveShapePaint(style: NonNullable<Extract<StructuredElement, { type: 'shape' }>['style']>): Paint | undefined {
  return style.paint
    ?? style.gradient
    ?? (style.fill ? { type: 'solid', color: style.fill } : undefined);
}
