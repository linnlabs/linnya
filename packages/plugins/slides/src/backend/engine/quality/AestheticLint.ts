/**
 * 先收集全部布局问题，再逐页执行审美规则，最后追加全稿规则和重复检测。
 * 同一页的配色检查和跨页主色统计共用一次采样。诊断编号取决于追加顺序，
 * 新规则在对应规则族中定义，在这里显式安排次序，见 aesthetic/README.md。
 */

import { flattenSlideElements, type PresentationInfo } from '@plugin/slides/shared/presentationInfo';
import type { FontDeliveryTarget } from '@plugin/slides/shared/fontDelivery';
import { LayoutLint } from './LayoutLint.js';
import { pickPrimaryHue, samplePageChromaticColors } from './aesthetic/colorSampling.js';
import { lintChartReadability } from './aesthetic/chartReadability.js';
import {
  lintTextDensity,
  lintHierarchy,
  lintElementCount,
  lintVisualAnchor,
} from './aesthetic/compositionRules.js';
import { lintUnusedContentArea, lintWhitespace, lintEdgeMargins } from './aesthetic/spacingRules.js';
import { lintFontSizeFloor, lintFontSizeTiers } from './aesthetic/fontSizeRules.js';
import {
  lintFontFamilyConsistency,
  lintFontFamilySubstitution,
  lintFontDelivery,
  lintFontStyleSubstitution,
} from './aesthetic/fontFamilyRules.js';
import { lintPaletteDiversity, lintPrimaryHueDrift } from './aesthetic/paletteRules.js';
import { lintImageAspect, lintImageResolution } from './aesthetic/imageRules.js';
import { analyzeSlideRepetition } from './aesthetic/repetition.js';
import { lintTextContrast } from './aesthetic/textContrast.js';
import type { TextBackdropRasters } from './definitions/textBackdropRaster.js';
import type { DirectionDeclaration } from '@plugin/slides/shared/designDirection';
import type { ReadingMode } from '@plugin/slides/shared/readingMode';
import { lintDirectionCarryThrough } from './aesthetic/directionRules.js';
import { computeMetrics } from './aesthetic/metrics.js';
import type {
  AestheticLintIssue,
  AestheticLintReport,
} from './aesthetic/types.js';

export type {
  AestheticLintCode,
  AestheticLintIssue,
  AestheticLintMetrics,
  AestheticLintReport,
  SlideRepetitionPair,
} from './aesthetic/types.js';

export interface AestheticLintOptions {
  /** 生成稿的字体目标环境；留空时不检查字体可交付性。 */
  readonly fontTarget?: FontDeliveryTarget;
  /** 生成稿在 theme.direction 声明的视觉方向；留空时不检查方向贯彻。 */
  readonly direction?: DirectionDeclaration;
  /** 生成稿的阅读方式，决定字号下限；导入稿和改稿留空，沿用固定下限。 */
  readonly readingMode?: ReadingMode;
  /** 压在照片、图表上的文字渲染出的底图（见 planTextBackdropRenders）；留空时这些字不判对比度。 */
  readonly textBackdrops?: TextBackdropRasters;
}

export class AestheticLint {
  private readonly layoutLint = new LayoutLint();

  lint(info: PresentationInfo, options: AestheticLintOptions = {}): AestheticLintReport {
    const layout = this.layoutLint.lint(info);
    const aesthetic: AestheticLintIssue[] = [];

    /** 跨页主色累积，供 lintPrimaryHueDrift 使用 */
    const slidePrimaryHues: Array<{ slideNumber: number; hue: number }> = [];

    for (const slide of info.slides) {
      const positioned = flattenSlideElements(slide.elements).filter((e) => e.position);
      aesthetic.push(...lintTextDensity(slide.number, info.slideSize, positioned));
      aesthetic.push(...lintHierarchy(slide.number, positioned));
      aesthetic.push(...lintWhitespace(slide.number, info.slideSize, positioned));
      aesthetic.push(...lintUnusedContentArea(slide.number, info.slideSize, positioned));
      aesthetic.push(...lintElementCount(slide.number, positioned));
      aesthetic.push(...lintVisualAnchor(slide.number, info.slideSize, positioned));
      /* P1 Tier-1：纯数值、零语义依赖 */
      aesthetic.push(...lintFontSizeFloor(slide.number, info.slideSize, positioned, options.readingMode));
      aesthetic.push(...lintFontSizeTiers(slide.number, positioned));
      aesthetic.push(...lintEdgeMargins(slide.number, info.slideSize, positioned));
      /* P1 Tier-1：颜色 / fit 通道 */
      const sampled = samplePageChromaticColors(positioned);
      aesthetic.push(...lintPaletteDiversity(slide.number, sampled));
      aesthetic.push(...lintTextContrast(slide.number, slide, info.slideSize, positioned, options.textBackdrops));
      aesthetic.push(...lintImageAspect(slide.number, positioned));
      aesthetic.push(...lintImageResolution(slide.number, info.slideSize, positioned));
      aesthetic.push(...lintChartReadability(slide.number, positioned));
      const primary = pickPrimaryHue(sampled);
      if (primary != null) {
        slidePrimaryHues.push({ slideNumber: slide.number, hue: primary });
      }
    }

    aesthetic.push(...lintFontFamilyConsistency(info));
    aesthetic.push(...lintFontFamilySubstitution(info, options.fontTarget));
    aesthetic.push(...lintFontDelivery(info, options.fontTarget));
    aesthetic.push(...lintFontStyleSubstitution(info));
    aesthetic.push(...lintPrimaryHueDrift(slidePrimaryHues));
    aesthetic.push(...lintDirectionCarryThrough(info, options.direction));
    const repetition = analyzeSlideRepetition(info);
    aesthetic.push(...repetition.issues);

    const metrics = computeMetrics(layout, aesthetic, repetition.pairs);
    return { layout, aesthetic, metrics };
  }
}
