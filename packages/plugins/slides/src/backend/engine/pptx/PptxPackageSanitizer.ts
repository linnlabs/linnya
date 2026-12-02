import { applyShapeTextAutofit, type ShapeTextAutofitPlan } from '../text/shapeTextAutofitPptx';
import JSZip from 'jszip';
import {
  DOMParser,
  XMLSerializer,
  type Document as XmlDocument,
  type Element as XmlElement,
} from '@xmldom/xmldom';
import { applyGradientFillsToSlideDocument, mayContainGradientMarker } from '../visual/pptxGradientPostProcessor';
import { applySlidePaintPatches, type PptxPaintWarning } from '../visual/pptxPaintPostProcessor';
import type { PptxPaintPatchPlan } from '../visual/pptxPaintPatchPlan';
import type { ThemeSpec } from '@plugin/slides/shared';
import { applyDeclaredThemeFonts } from './applyDeclaredThemeFonts';
import { applySvgGraphicPptxFallback, assertPngAndSvgContentTypes } from '../svgGraphic/pptx/applySvgGraphicPptxFallbacks';
import type { SvgGraphicPptxFallbackPlanEntry } from '../svgGraphic/pptx/svgGraphicPptxPlan';
import { applyFormulaPptxPatches } from '../mathFormula/pptx/applyFormulaPptxPatches';
import type { FormulaPptxPatchPlan } from '../mathFormula/pptx/formulaPptxPlan';
import type { ChartPptxPatch } from '../chart/chartPptx';
import { applyChartPptxStyle } from '../chart/applyChartPptxStyles';
import { applyEastAsianRunLanguage } from '../text/eastAsianRunLanguagePptx';
import { renumberObjectIds, resolveObjectIdConflicts } from './objectIds';
import { dedupePptxMedia } from './dedupePptxMedia';
import { SvgGraphicMaterializationError } from '../svgGraphic/definitions/svgGraphicMaterializationError';
import { MathFormulaCompileError } from '../mathFormula/definitions/MathFormulaCompileError';

export interface PptxPackageSanitizeOptions {
  readonly shapeTextPlan?: ShapeTextAutofitPlan;
  readonly paintPlan?: PptxPaintPatchPlan;
  readonly declaredThemeFonts?: NonNullable<ThemeSpec['fonts']>;
  readonly svgGraphicFallbacks?: readonly SvgGraphicPptxFallbackPlanEntry[];
  readonly formulaPlan?: FormulaPptxPatchPlan;
  readonly chartPlan?: readonly ChartPptxPatch[];
  /**
   * 把 PptxGenJS 默认写的 `lang="en-US"` 按 run 文字改成 zh-CN / ja-JP / ko-KR。
   * 只给本插件生成的稿子打开；导入稿导出必须保持作者原有的语言标记，不能打开。
   */
  readonly markEastAsianRunLanguage?: boolean;
  /**
   * 把每个 part 内的对象编号（`cNvPr/@id`）重排成 1..n。只给本插件生成的稿子打开，
   * 因为生成稿里没有按编号引用形状的连接线与动画。
   * 导入稿导出必须保持作者原有编号（连接线、动画、批注都按编号引用形状），不能打开；
   * 缺省时只给同一 part 内冲突或缺失的编号分配不冲突的新编号。
   */
  readonly renumberObjectIds?: boolean;
  /**
   * 合并字节相同的媒体文件。只给本插件生成的稿子打开：生成稿每个图片元素各写一份媒体，
   * 同图多次引用会成倍放大包体。导入稿由 PowerPoint 等工具保存，本来就共享媒体，
   * 导出时不改动作者的包结构。
   */
  readonly dedupeMedia?: boolean;
  /** 补丁无法完整落地但不影响导出时的报告出口；缺省不报告。 */
  readonly onWarning?: (warning: PptxPaintWarning) => void;
}

/**
 * PptxPackageSanitizer
 *
 * 清理 PptxGenJS / pptx-automizer 产出的常见 OOXML 包问题，
 * 尤其是重复或悬空的 [Content_Types].xml overrides。
 */
export class PptxPackageSanitizer {
  private readonly parser = new DOMParser();
  private readonly serializer = new XMLSerializer();

  async sanitize(buffer: Buffer, options: PptxPackageSanitizeOptions = {}): Promise<Buffer> {
    const zip = await JSZip.loadAsync(buffer);
    return await this.patchPackage(zip, options) ? zip.generateAsync({ type: 'nodebuffer' }) : buffer;
  }

  /** 生成稿直接修补尚未归档的部件，保留导入稿无变化时返回原字节的合同。 */
  async finishGeneratedPackage(zip: JSZip, options: PptxPackageSanitizeOptions): Promise<Buffer> {
    await this.patchPackage(zip, options);
    return zip.generateAsync({ type: 'nodebuffer' });
  }

  private async patchPackage(zip: JSZip, options: PptxPackageSanitizeOptions): Promise<boolean> {
    const contentTypesFile = zip.file('[Content_Types].xml');
    if (!contentTypesFile) {
      return false;
    }

    const xml = await contentTypesFile.async('text');
    const doc = this.parser.parseFromString(xml, 'application/xml');
    const types = doc.documentElement;
    if (!types) {
      return false;
    }

    const existingParts = new Set(Object.keys(zip.files));
    const seenDefaults = new Set<string>();
    const seenOverrides = new Set<string>();
    const toRemove: XmlElement[] = [];
    let mutated = false;

    for (let i = 0; i < types.childNodes.length; i++) {
      const child = types.childNodes.item(i);
      if (!child || child.nodeType !== 1) {
        continue;
      }

      const element = child as XmlElement;
      if (element.tagName.endsWith('Default')) {
        const extension = element.getAttribute('Extension') ?? '';
        if (seenDefaults.has(extension)) {
          toRemove.push(element);
        } else {
          seenDefaults.add(extension);
        }
        continue;
      }

      if (element.tagName.endsWith('Override')) {
        const partName = element.getAttribute('PartName') ?? '';
        const normalizedPart = normalizePartName(partName);

        if (seenOverrides.has(normalizedPart) || !existingParts.has(normalizedPart)) {
          toRemove.push(element);
        } else {
          seenOverrides.add(normalizedPart);
        }
      }
    }

    if (toRemove.length > 0) {
      mutated = true;
      for (const element of toRemove) {
        element.parentNode?.removeChild(element);
      }

      zip.file('[Content_Types].xml', this.serializer.serializeToString(doc));
    }

    if (options.svgGraphicFallbacks?.length) assertPngAndSvgContentTypes(doc);
    const partsChanged = await this.patchPresentationParts(zip, options);
    const themeChanged = await applyDeclaredThemeFonts(zip, options.declaredThemeFonts);
    mutated = mutated || partsChanged || themeChanged;
    // 放在最后：前面的补丁（SVG 兜底图）会替换媒体字节，合并要按最终字节判断。
    if (options.dedupeMedia) {
      const mediaMutated = await dedupePptxMedia(zip);
      mutated = mutated || mediaMutated;
    }

    return mutated;
  }

  /** 各补丁在同一页 DOM 上依序可见；处理完即释放，不缓存整份文稿。 */
  private async patchPresentationParts(zip: JSZip, options: PptxPackageSanitizeOptions): Promise<boolean> {
    const text = options.shapeTextPlan?.slides;
    const paint = groupByPage(options.paintPlan?.slides, p => p.slideIndex + 1);
    const formulas = groupByPage(options.formulaPlan?.entries, p => p.slideIndex + 1);
    const charts = groupByPage(options.chartPlan, p => p.slideIndex + 1);
    const svgs = groupByPage(options.svgGraphicFallbacks, p => p.slideNumber);
    const assignedFallbackHashes = new Map<string, string>();
    const paths = new Set(Object.keys(zip.files).filter(path => OBJECT_PART.test(path)));
    // 计划里的缺页仍要触发对应的领域错误，不能在遍历现有文件时悄悄跳过。
    for (const page of [...paint.keys(), ...formulas.keys(), ...charts.keys(), ...svgs.keys()]) {
      paths.add(`ppt/slides/slide${page}.xml`);
    }
    for (const index of text?.keys() ?? []) paths.add(`ppt/slides/slide${index + 1}.xml`);

    let mutated = false;
    for (const path of paths) {
      const pageMatch = SLIDE_PART.exec(path);
      const page = pageMatch ? Number(pageMatch[1]) : 0;
      const svg = svgs.get(page);
      const formula = formulas.get(page);
      const chart = charts.get(page);
      const autofit = text?.get(page - 1);
      const paints = paint.get(page);
      const file = zip.file(path);
      if (!file) {
        if (formula) throw new MathFormulaCompileError('slides.formula.pptx_patch_failed', `公式所在页面不存在：${page}。`);
        if (svg) throw new SvgGraphicMaterializationError('slides.svg.pptx_embedding_failed', `Missing SVG slide ${path}.`);
        throw new Error(`PPTX materialization: missing ${path}`);
      }
      const xml = await file.async('text');
      const ids = xml.includes('cNvPr') || xml.includes('<!DOCTYPE');
      const gradient = page > 0 && (mayContainGradientMarker(xml) || autofit?.some(entry => entry.originalName && mayContainGradientMarker(entry.originalName)));
      const language = options.markEastAsianRunLanguage && (page > 0 || path.startsWith('ppt/notesSlides/'));
      if (!ids && !gradient && !language && !autofit && !paints && !svg && !formula && !chart) continue;
      const doc = this.parser.parseFromString(xml, 'application/xml');
      let dirty = ids && (options.renumberObjectIds ? renumberObjectIds(doc) : resolveObjectIdConflicts(doc));
      if (autofit?.length) {
        applyShapeTextAutofit(doc, autofit);
        dirty = true;
      }
      for (const patch of paints ?? []) dirty = applySlidePaintPatches(doc, patch, options.onWarning) || dirty;
      if (gradient) dirty = applyGradientFillsToSlideDocument(doc) || dirty;
      let rels: XmlDocument | undefined;
      if (svg || chart) {
        const relsPath = `ppt/slides/_rels/slide${page}.xml.rels`;
        const relsFile = zip.file(relsPath);
        if (!relsFile) {
          if (svg) throw new SvgGraphicMaterializationError('slides.svg.pptx_embedding_failed', `Missing SVG relationship part ${relsPath}.`);
          throw new Error(`Chart materialization: missing ${relsPath}`);
        }
        rels = this.parser.parseFromString(await relsFile.async('text'), 'application/xml');
      }
      if (svg && rels) {
        for (const entry of svg) await applySvgGraphicPptxFallback(zip, path, doc, rels, entry, assignedFallbackHashes);
        mutated = true;
      }
      if (formula) {
        applyFormulaPptxPatches(doc, formula);
        dirty = true;
      }
      if (chart && rels) {
        for (const entry of chart) await applyChartPptxStyle(zip, path, doc, rels, entry);
        dirty = true;
      }
      if (language) dirty = applyEastAsianRunLanguage(doc) || dirty;
      if (dirty) {
        zip.file(path, this.serializer.serializeToString(doc));
        mutated = true;
      }
    }
    return mutated;
  }
}

function normalizePartName(partName: string): string {
  return partName.startsWith('/') ? partName.slice(1) : partName;
}

const SLIDE_PART = /^ppt\/slides\/slide(\d+)\.xml$/;
const OBJECT_PART = /^ppt\/(slides\/slide|notesSlides\/notesSlide|slideLayouts\/slideLayout|slideMasters\/slideMaster|notesMasters\/notesMaster)\d+\.xml$/;

function groupByPage<T>(entries: readonly T[] | undefined, pageOf: (entry: T) => number): Map<number, T[]> {
  const pages = new Map<number, T[]>();
  for (const entry of entries ?? []) {
    const number = pageOf(entry);
    const group = pages.get(number);
    if (group) group.push(entry);
    else pages.set(number, [entry]);
  }
  return pages;
}
