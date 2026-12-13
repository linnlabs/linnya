import { hueName } from '@linnya/color-core/palette';
import { circularMeanDeg, circularStdDeviationDeg } from '../colorUtils.js';
import type { ChromaticSample } from './colorSampling.js';
import { PALETTE_HUE_BUCKET_LIMIT, PRIMARY_HUE_DRIFT_THRESHOLD_DEG } from './thresholds.js';
import type { AestheticLintIssue } from './types.js';

/**
 * 单页非中性主色 hue 簇数 > 4 → warning。
 *
 * 流程：
 * 1. 采样所有元素的 fill / textColor，过滤中性色（近灰/近白/近黑）。
 * 2. 按 OKLCH 色相名（12 档）聚类，统计用到几种（即"色相簇数"）。
 * 3. 桶数 > 4 → warning。
 *
 * 为什么不直接 distinct hex？
 * - 同主色的浅深 tone（如 #1F4F8A / #2A66B0）算 1 个色相簇而非 2。
 * - 中性色（白/灰/黑及其近邻）不计入"色彩"。
 */
export function lintPaletteDiversity(
  slideNumber: number,
  sampled: ChromaticSample[],
): AestheticLintIssue[] {
  if (sampled.length === 0) return [];
  const buckets = new Set<string>();
  for (const s of sampled) {
    buckets.add(hueName(s.color.h));
  }
  if (buckets.size <= PALETTE_HUE_BUCKET_LIMIT) return [];

  /* sample 列表去重并截短，仅作消息提示 */
  const seen = new Set<string>();
  const sampleHexes: string[] = [];
  for (const s of sampled) {
    const key = s.hex.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    sampleHexes.push(s.hex);
    if (sampleHexes.length >= 6) break;
  }
  return [{
    code: 'palette_too_diverse',
    severity: 'warning',
    confidence: 'medium',
    slides: [slideNumber],
    evidence: {
      kind: 'color_palette',
      hueClusterCount: buckets.size,
      limit: PALETTE_HUE_BUCKET_LIMIT,
      sampleColors: sampleHexes,
      sampleCount: sampled.length,
    },
  }];
}

/**
 * 跨页主色 OKLCH 色相圆形 stddev > 阈值 → warning。
 *
 * 主色定义：每页"非中性色簇中按面积加权的最大者"——见 `pickPrimaryHue`。
 *
 * 圆形 stddev：把 hue 视为单位圆角度做矢量平均，
 * 自然处理 350°/10° 的环绕邻近性。
 */
export function lintPrimaryHueDrift(
  primaries: Array<{ slideNumber: number; hue: number }>,
): AestheticLintIssue[] {
  if (primaries.length < 2) return [];
  const stddev = circularStdDeviationDeg(primaries.map((p) => p.hue));
  if (stddev <= PRIMARY_HUE_DRIFT_THRESHOLD_DEG) return [];

  return [{
    code: 'primary_hue_drift',
    severity: 'warning',
    confidence: 'medium',
    slides: primaries.map((primary) => primary.slideNumber),
    evidence: {
      kind: 'hue_drift',
      primaryHues: primaries.map((primary) => ({
        slideNumber: primary.slideNumber,
        hueDegrees: primary.hue,
        hueName: hueName(primary.hue),
      })),
      circularMeanDegrees: circularMeanDeg(primaries.map((primary) => primary.hue)),
      circularStdDevDegrees: stddev,
      thresholdDegrees: PRIMARY_HUE_DRIFT_THRESHOLD_DEG,
    },
  }];
}
