import { applyShapeTextAutofit, type ShapeTextAutofitPlan } from '../text/shapeTextAutofitPptx';
import JSZip from 'jszip';
import {
  DOMParser,
  XMLSerializer,
  type Element as XmlElement,
} from '@xmldom/xmldom';
import { applyPptxGradientFills } from '../visual/pptxGradientPostProcessor';
import { applyPptxPaintPatches, type PptxPaintWarning } from '../visual/pptxPaintPostProcessor';
import type { PptxPaintPatchPlan } from '../visual/pptxPaintPatchPlan';
import type { ThemeSpec } from '@plugin/slides/shared';
import { applyDeclaredThemeFonts } from './applyDeclaredThemeFonts';
import { applySvgGraphicPptxFallbacks } from '../svgGraphic/pptx/applySvgGraphicPptxFallbacks';
import type { SvgGraphicPptxFallbackPlanEntry } from '../svgGraphic/pptx/svgGraphicPptxPlan';
import { applyFormulaPptxPatches } from '../mathFormula/pptx/applyFormulaPptxPatches';
import type { FormulaPptxPatchPlan } from '../mathFormula/pptx/formulaPptxPlan';
import type { ChartPptxPatch } from '../chart/chartPptx';
import { applyChartPptxStyles } from '../chart/applyChartPptxStyles';
import { applyEastAsianRunLanguage } from '../text/eastAsianRunLanguagePptx';
import { renumberObjectIds, resolveObjectIdConflicts } from './objectIds';
import { dedupePptxMedia } from './dedupePptxMedia';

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

    const idMutated = await this.normalizePartObjectIds(zip, options.renumberObjectIds === true);
    mutated = mutated || idMutated;
    const textMutated = await applyShapeTextAutofit(zip, options.shapeTextPlan);
    mutated = mutated || textMutated;
    const paintMutated = await applyPptxPaintPatches(zip, options.paintPlan, options.onWarning);
    mutated = mutated || paintMutated;
    // 兼容尚未迁移的历史 marker 文件；新编译链只走内存 Paint plan。
    const gradientMutated = await applyPptxGradientFills(zip);
    mutated = mutated || gradientMutated;
    const themeFontMutated = await applyDeclaredThemeFonts(zip, options.declaredThemeFonts);
    mutated = mutated || themeFontMutated;
    const svgFallbackMutated = await applySvgGraphicPptxFallbacks(
      zip,
      options.svgGraphicFallbacks,
    );
    mutated = mutated || svgFallbackMutated;
    const formulaMutated = await applyFormulaPptxPatches(zip, options.formulaPlan);
    mutated = mutated || formulaMutated;
    const chartMutated = await applyChartPptxStyles(zip, options.chartPlan);
    mutated = mutated || chartMutated;
    if (options.markEastAsianRunLanguage) {
      const languageMutated = await applyEastAsianRunLanguage(zip);
      mutated = mutated || languageMutated;
    }
    // 放在最后：前面的补丁（SVG 兜底图）会替换媒体字节，合并要按最终字节判断。
    if (options.dedupeMedia) {
      const mediaMutated = await dedupePptxMedia(zip);
      mutated = mutated || mediaMutated;
    }

    return mutated;
  }

  private async normalizePartObjectIds(zip: JSZip, renumber: boolean): Promise<boolean> {
    const partFiles = Object.keys(zip.files).filter((file) => (
      /^ppt\/slides\/slide\d+\.xml$/.test(file)
      || /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(file)
      || /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(file)
      || /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(file)
      || /^ppt\/notesMasters\/notesMaster\d+\.xml$/.test(file)
    ));

    let mutated = false;
    for (const path of partFiles) {
      const file = zip.file(path);
      if (!file) continue;

      const xml = await file.async('text');
      const doc = this.parser.parseFromString(xml, 'application/xml');
      const changed = renumber ? renumberObjectIds(doc) : resolveObjectIdConflicts(doc);
      if (!changed) continue;

      mutated = true;
      zip.file(path, this.serializer.serializeToString(doc));
    }

    return mutated;
  }
}

function normalizePartName(partName: string): string {
  return partName.startsWith('/') ? partName.slice(1) : partName;
}
