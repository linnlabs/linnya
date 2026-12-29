import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { resolveReadingModeFontFloor, type ReadingMode } from '@plugin/slides/shared/readingMode';
import { hasDecorativeRole, isChromeTextRole } from '../SpatialSemantics.js';
import { buildDiagnosticNodeRef } from '../functions/buildDiagnosticNodeRef.js';
import { clusterByGranularity } from './elementUtils.js';
import {
  FONT_SIZE_NEAR_UNREADABLE_PT,
  FONT_SIZE_RECOMMENDED_FLOOR_PT,
  FONT_SIZE_TIER_GRANULARITY_PT,
  FONT_SIZE_TIER_LIMIT,
} from './thresholds.js';
import type { AestheticLintIssue } from './types.js';
import { scaleFontSizes, collectElementFontSizes, resolveRecommendedFontFloor } from './functions/fontSizes.js';

/**
 * 检查实际 run 的最小字号；旧输入没有 paragraphs 时才退回元素摘要字号。
 * near-unreadable 阈值对所有角色一致。
 *
 * 生成稿传入阅读方式：正文、图注标签、脚注来源三档下限按阅读方式取值，再按页宽折算。
 * 导入稿和改稿不传，沿用固定下限，避免催 Agent 改作者原有字号。
 */
export function lintFontSizeFloor(
  slideNumber: number,
  slideSize: { width: number },
  elements: SlideElementInfo[],
  readingMode?: ReadingMode,
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  for (const element of elements) {
    issues.push(...lintTableCellFontSizeFloor(slideNumber, element));
    if (element.type !== 'text' && element.type !== 'formula' && element.paragraphs == null) continue;
    const sizes = scaleFontSizes(collectElementFontSizes(element), element.textLayout);
    if (sizes.length === 0) continue;
    const size = Math.min(...sizes);
    const recommendedFloor = readingMode
      ? resolveReadingModeFontFloor(element.semanticRole, readingMode, slideSize.width)
      : resolveRecommendedFontFloor(element.semanticRole);

    if (size < FONT_SIZE_NEAR_UNREADABLE_PT) {
      issues.push({
        code: 'font_size_below_floor',
        severity: 'warning',
        confidence: 'high',
        slides: [slideNumber],
        evidence: {
          kind: 'scalar_metric',
          metric: 'font_size',
          actual: size,
          operator: 'lt',
          threshold: FONT_SIZE_NEAR_UNREADABLE_PT,
          unit: 'pt',
          sampleCount: sizes.length,
          samples: sizes,
          node: buildDiagnosticNodeRef(element),
          semanticRole: element.semanticRole ?? 'general_text',
        },
      });
    } else if (size < recommendedFloor) {
      issues.push({
        code: 'font_size_below_floor',
        severity: 'warning',
        confidence: 'medium',
        slides: [slideNumber],
        evidence: {
          kind: 'scalar_metric',
          metric: 'font_size',
          actual: size,
          operator: 'lt',
          threshold: recommendedFloor,
          unit: 'pt',
          sampleCount: sizes.length,
          samples: sizes,
          node: buildDiagnosticNodeRef(element),
          semanticRole: element.semanticRole ?? 'general_text',
        },
      });
    }
  }
  return issues;
}

/**
 * 表格格子放不下时整格缩字（shrink-text），作者写的字号不变、实际显示更小。表格不按阅读方式套正文下限，
 * 按通用建议下限检查缩放后的字号，接近不可读时提高置信度。
 */
function lintTableCellFontSizeFloor(slideNumber: number, element: SlideElementInfo): AestheticLintIssue[] {
  const cells = element.tableInfo?.cells ?? [];
  const sizes = cells.flatMap((cell) => scaleFontSizes(
    cell.paragraphs.flatMap((paragraph) => paragraph.runs)
      .map((run) => run.fontSize)
      .filter((size): size is number => typeof size === 'number' && Number.isFinite(size) && size > 0),
    cell.textLayout,
  ));
  if (sizes.length === 0) return [];
  const size = Math.min(...sizes);
  // 表格默认 9.5pt 起步，阅读模式的正文下限（14pt 起）对表格太严；只用通用建议下限与近不可读阈值。
  if (size >= FONT_SIZE_RECOMMENDED_FLOOR_PT) return [];
  const unreadable = size < FONT_SIZE_NEAR_UNREADABLE_PT;
  return [{
    code: 'font_size_below_floor',
    severity: 'warning',
    confidence: unreadable ? 'high' : 'medium',
    slides: [slideNumber],
    evidence: {
      kind: 'scalar_metric',
      metric: 'font_size',
      actual: size,
      operator: 'lt',
      threshold: unreadable ? FONT_SIZE_NEAR_UNREADABLE_PT : FONT_SIZE_RECOMMENDED_FLOOR_PT,
      unit: 'pt',
      sampleCount: sizes.length,
      samples: [...new Set(sizes)],
      node: buildDiagnosticNodeRef(element),
      semanticRole: element.semanticRole ?? 'general_text',
    },
  }];
}

/**
 * 检查单页字号档位数。相差不超过 0.5pt 的字号聚为同一档，档位数 > 4 → warning。
 * 典型 slide 应 ≤ 4 档（主标题 / 副标题 / 正文 / 注释）；超过意味着层级信号发散。
 */
export function lintFontSizeTiers(
  slideNumber: number,
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const sizes: number[] = [];
  for (const element of elements) {
    // 页边辅助信息与装饰字都不是正文层级。
    if (element.type !== 'text' || isChromeTextRole(element.semanticRole) || hasDecorativeRole(element.semanticRole)) continue;
    const size = element.fontSize;
    if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
      sizes.push(size);
    }
  }
  if (sizes.length < 2) return [];

  const tiers = clusterByGranularity(sizes, FONT_SIZE_TIER_GRANULARITY_PT);
  if (tiers.length <= FONT_SIZE_TIER_LIMIT) return [];

  return [{
    code: 'font_size_tier_overload',
    severity: 'warning',
    confidence: 'medium',
    slides: [slideNumber],
    evidence: {
      kind: 'scalar_metric',
      metric: 'font_size_tiers',
      actual: tiers.length,
      operator: 'gt',
      threshold: FONT_SIZE_TIER_LIMIT,
      unit: 'count',
      sampleCount: sizes.length,
      samples: tiers,
    },
  }];
}
