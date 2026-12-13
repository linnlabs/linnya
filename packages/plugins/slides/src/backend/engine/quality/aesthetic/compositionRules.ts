import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { buildDiagnosticNodeRef } from '../functions/buildDiagnosticNodeRef.js';
import { MAX_ELEMENTS_PER_SLIDE, TEXT_DENSITY_HIGH, TEXT_DENSITY_LOW } from './thresholds.js';
import type { AestheticLintIssue } from './types.js';

export function lintTextDensity(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const issues: AestheticLintIssue[] = [];
  const slideArea = slideSize.width * slideSize.height;
  const textElements = elements.filter((e) => e.type === 'text' && e.position);

  let textArea = 0;
  for (const el of textElements) {
    if (el.position) {
      textArea += el.position.w * el.position.h;
    }
  }

  const ratio = textArea / slideArea;

  if (ratio > TEXT_DENSITY_HIGH) {
    issues.push({
      code: 'text_too_dense',
      severity: 'warning',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'scalar_metric',
        metric: 'text_area_ratio',
        actual: ratio,
        operator: 'gt',
        threshold: TEXT_DENSITY_HIGH,
        unit: 'ratio',
        sampleCount: textElements.length,
        samples: [textArea, slideArea],
      },
    });
  } else if (textElements.length > 0 && ratio < TEXT_DENSITY_LOW) {
    issues.push({
      code: 'text_too_sparse',
      severity: 'info',
      confidence: 'low',
      slides: [slideNumber],
      evidence: {
        kind: 'scalar_metric',
        metric: 'text_area_ratio',
        actual: ratio,
        operator: 'lt',
        threshold: TEXT_DENSITY_LOW,
        unit: 'ratio',
        sampleCount: textElements.length,
        samples: [textArea, slideArea],
      },
    });
  }

  return issues;
}

export function lintHierarchy(
  slideNumber: number,
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  const textElements = elements.filter((e) => e.type === 'text' && e.position);
  if (textElements.length < 2) return [];

  // 估算字号范围（从 position.h 推断）
  const heights = textElements
    .map((e) => e.position!.h)
    .filter((h) => h > 0);

  if (heights.length < 2) return [];

  const maxH = Math.max(...heights);
  const minH = Math.min(...heights);

  // 用高度差作为层级代理（高度越大通常字号越大）
  const heightRange = maxH - minH;
  if (heightRange < 0.15) {
    return [{
      code: 'weak_hierarchy',
      severity: 'info',
      confidence: 'low',
      slides: [slideNumber],
      evidence: {
        kind: 'scalar_metric',
        metric: 'text_height_range',
        actual: heightRange,
        operator: 'lt',
        threshold: 0.15,
        unit: 'in',
        sampleCount: heights.length,
        samples: heights,
      },
    }];
  }

  return [];
}

export function lintElementCount(
  slideNumber: number,
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  if (elements.length > MAX_ELEMENTS_PER_SLIDE) {
    return [{
      code: 'too_many_elements',
      severity: 'warning',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'scalar_metric',
        metric: 'renderable_count',
        actual: elements.length,
        operator: 'gt',
        threshold: MAX_ELEMENTS_PER_SLIDE,
        unit: 'count',
        sampleCount: elements.length,
        samples: [],
      },
    }];
  }
  return [];
}

/**
 * 检查页面是否"既无几何锚点也无字号锚点"。
 *
 * 设计权衡：均衡布局是合法设计选择（modern minimalist / consulting / academic
 * 风格普遍如此），不应该被识别为缺陷。旧版触发条件（4 元素 + 最大 < 1.5×次大）
 * 误判率极高，会误导 AI 把均衡 grid 改成"hero + 配角"破坏整体风格。
 *
 * 收紧后的触发要求**同时满足**三条：
 * 1. 元素数 ≥ 6（少元素页面通常本身就靠 layout 自洽，不需要锚点）
 * 2. 最大几何元素面积 < 整页 25%（确实没有几何上的锚点）
 * 3. 最大文本字号 < 18pt（也没有字号上的"标题锚点"）
 *
 * 即使满足，输出仍为 `severity: 'info'`，且 `PptInspectTool` 默认会把这条
 * 隐藏，仅在 verbose 模式下输出，避免 AI 误把"风格选择"当作"必须修复的缺陷"。
 */
export function lintVisualAnchor(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: SlideElementInfo[],
): AestheticLintIssue[] {
  if (elements.length < 6) return [];

  const positioned = elements.filter((e) => e.position);
  if (positioned.length < 6) return [];

  const areas = positioned.map((e) => e.position!.w * e.position!.h);
  const largestArea = Math.max(...areas);
  const largestNode = positioned[areas.indexOf(largestArea)];
  if (!largestNode?.position) return [];
  const slideArea = slideSize.width * slideSize.height;
  const largestAreaRatio = largestArea / slideArea;

  if (largestAreaRatio >= 0.25) return [];

  const maxTextNode = positioned.reduce<SlideElementInfo | undefined>((current, element) => {
    if (element.type !== 'text') return current;
    return current == null || (element.fontSize ?? 0) > (current.fontSize ?? 0) ? element : current;
  }, undefined);
  const maxFontSize = positioned.reduce((acc, e) => {
    const fs = e.fontSize ?? 0;
    return fs > acc ? fs : acc;
  }, 0);
  if (maxFontSize >= 18) return [];

  return [{
    code: 'missing_visual_anchor',
    severity: 'info',
    confidence: 'low',
    slides: [slideNumber],
    evidence: {
      kind: 'visual_anchor',
      largestNode: buildDiagnosticNodeRef(largestNode),
      largestAreaRatio,
      ...(maxTextNode?.position ? { maxTextNode: buildDiagnosticNodeRef(maxTextNode) } : {}),
      maxFontSizePt: maxFontSize,
      areaRatioThreshold: 0.25,
      fontSizeThresholdPt: 18,
      sampleCount: positioned.length,
    },
  }];
}
