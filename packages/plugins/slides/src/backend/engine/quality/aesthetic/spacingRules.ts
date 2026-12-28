import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { hasDecorativeRole } from '../SpatialSemantics.js';
import { buildDiagnosticNodeRef } from '../functions/buildDiagnosticNodeRef.js';
import { resolvePageBounds, resolvePageMargins } from '../functions/resolvePageBounds.js';
import {
  EDGE_MARGIN_MIN_IN,
  FULL_BLEED_RATIO,
  UNUSED_BOTTOM_RATIO,
  UNUSED_BOTTOM_STRIPS,
  WHITESPACE_IMBALANCE,
} from './thresholds.js';
import type { AestheticLintIssue } from './types.js';
import { findWidestContentGap } from './functions/contentGaps.js';

export function lintUnusedContentArea(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const best = findWidestContentGap(slideSize, elements);
  if (best == null || best.strips * 3 < UNUSED_BOTTOM_STRIPS) return [];
  const unusedRatio = (best.bottom - best.top) / slideSize.height;
  return [{
    code: 'content_area_underused',
    severity: 'warning',
    confidence: 'medium',
    slides: [slideNumber],
    evidence: {
      kind: 'scalar_metric',
      metric: 'unused_bottom_ratio',
      actual: unusedRatio,
      operator: 'gt',
      threshold: UNUSED_BOTTOM_RATIO,
      unit: 'ratio',
      sampleCount: 3,
      samples: [best.top, best.bottom, best.strips / UNUSED_BOTTOM_STRIPS],
    },
  }];
}

export function lintWhitespace(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  let minX = Infinity, minY = Infinity;
  let maxX = -Infinity, maxY = -Infinity;

  for (const el of elements) {
    if (!el.position) continue;
    const p = resolvePageBounds(el, el.position);
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + p.w);
    maxY = Math.max(maxY, p.y + p.h);
  }

  if (minX === Infinity) return [];
  const leftMargin = minX;
  const rightMargin = slideSize.width - maxX;
  const topMargin = minY;
  const bottomMargin = slideSize.height - maxY;

  const issues: AestheticLintIssue[] = [];

  // 左右不平衡
  const hTotal = leftMargin + rightMargin;
  if (hTotal > 0) {
    const hImbalance = Math.abs(leftMargin - rightMargin) / hTotal;
    if (hImbalance > WHITESPACE_IMBALANCE && leftMargin > 0.3 && rightMargin > 0.3) {
      issues.push({
        code: 'unbalanced_whitespace',
        severity: 'info',
        confidence: 'low',
        slides: [slideNumber],
        evidence: {
          kind: 'margin_balance',
          axis: 'horizontal',
          margins: { left: leftMargin, right: rightMargin, top: topMargin, bottom: bottomMargin },
          imbalanceRatio: hImbalance,
          threshold: WHITESPACE_IMBALANCE,
        },
      });
    }
  }

  // 上下不平衡（仅在内容集中在上半部分或下半部分时提示）
  const vTotal = topMargin + bottomMargin;
  if (vTotal > 0) {
    const vImbalance = Math.abs(topMargin - bottomMargin) / vTotal;
    if (vImbalance > WHITESPACE_IMBALANCE && bottomMargin > 1.5) {
      issues.push({
        code: 'unbalanced_whitespace',
        severity: 'info',
        confidence: 'low',
        slides: [slideNumber],
        evidence: {
          kind: 'margin_balance',
          axis: 'vertical',
          margins: { left: leftMargin, right: rightMargin, top: topMargin, bottom: bottomMargin },
          imbalanceRatio: vImbalance,
          threshold: WHITESPACE_IMBALANCE,
        },
      });
    }
  }

  return issues;
}

/**
 * 检查元素是否过于贴近画布边缘（< 0.3"）。
 *
 * **轴独立的 full-bleed 豁免**（避免误报，避免漏报）：
 * - 元素宽度 ≥ 95% 画布宽 → 视为水平 full-bleed → 仅豁免左/右贴边检查
 * - 元素高度 ≥ 95% 画布高 → 视为垂直 full-bleed → 仅豁免上/下贴边检查
 *
 * 这样：
 * - 背景图（横纵都 ≥ 95%）→ 4 边都豁免 ✅
 * - 顶部全宽分隔条（宽 100% / 高 0.05"）→ 仅豁免左右，但因为高度本来就极小、
 *   它和上下边缘"贴"是设计意图，所以也不会触发（仅 4 边都贴近时才报）
 * - 仅一边超出阈值的"装饰矩形"→ 触发，提示 AI 加 padding
 *
 * **报警策略**：每个元素最多触发一次，把违例边汇总在一条 message 里，避免噪声。
 * 多个元素同侧贴边各自独立报警——更精准，且 cookbook 反例（"3 个文本框都贴左边"）
 * 也能被完整捕捉到。
 */
export function lintEdgeMargins(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  const horizontalFullBleedRatio = FULL_BLEED_RATIO;
  const verticalFullBleedRatio = FULL_BLEED_RATIO;

  for (const element of elements) {
    if (!element.position || hasDecorativeRole(element.semanticRole)) continue;
    const p = resolvePageBounds(element, element.position);
    // 元素超出画布或负坐标本身是 LayoutLint 关注点，这里只看真正"在画布内但贴边"的情形
    if (p.w <= 0 || p.h <= 0) continue;
    if (p.x < 0 || p.y < 0) continue;
    if (p.x + p.w > slideSize.width + 1e-3) continue;
    if (p.y + p.h > slideSize.height + 1e-3) continue;

    const isHorizontalFullBleed = p.w >= slideSize.width * horizontalFullBleedRatio;
    const isVerticalFullBleed = p.h >= slideSize.height * verticalFullBleedRatio;

    const violations: Array<'left' | 'right' | 'top' | 'bottom'> = [];
    const margins = resolvePageMargins(p, slideSize);
    if (!isHorizontalFullBleed) {
      if (margins.left < EDGE_MARGIN_MIN_IN) violations.push('left');
      if (margins.right < EDGE_MARGIN_MIN_IN) violations.push('right');
    }
    if (!isVerticalFullBleed) {
      if (margins.top < EDGE_MARGIN_MIN_IN) violations.push('top');
      if (margins.bottom < EDGE_MARGIN_MIN_IN) violations.push('bottom');
    }

    if (violations.length === 0) continue;

    issues.push({
      code: 'element_edge_margin',
      severity: 'info',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'node_bounds',
        assessment: 'insufficient_margin',
        node: buildDiagnosticNodeRef(element),
        referenceBox: { x: 0, y: 0, w: slideSize.width, h: slideSize.height, unit: 'in' },
        margins,
        violatedSides: violations,
        thresholdInches: EDGE_MARGIN_MIN_IN,
        policyId: 'safe_edge_margin',
        fullBleedAxes: [
          ...(isHorizontalFullBleed ? ['horizontal' as const] : []),
          ...(isVerticalFullBleed ? ['vertical' as const] : []),
        ],
      },
    });
  }
  return issues;
}
