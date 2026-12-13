import { assessFontDelivery, type FontDeliveryTarget } from '@plugin/slides/shared/fontDelivery';
import { flattenSlideElements, type PresentationInfo } from '@plugin/slides/shared/presentationInfo';
import type { TextFontScript } from '@plugin/slides/shared/textFontIdentity';
import { FONT_FAMILY_COUNT_PER_SCRIPT_LIMIT } from './thresholds.js';
import type { AestheticLintIssue } from './types.js';
import {
  collectFontUsage,
  formatFontStyle,
  collectUsageSlides,
  normalizeFontFamily,
} from './functions/fontUsage.js';

/**
 * 只消费每个 run 已有的 resolved family / script / resolution 事实：
 * - weight/style 不构成新 family；
 * - Latin 与 East Asian 分开统计，允许正常的双脚本主题配对；
 * - unresolved 单独报告，不混入 family 数量；
 * - 缺少正式解析事实的旧输入跳过，禁止重新根据原始 family 字符串猜测。
 */
export function lintFontFamilyConsistency(info: PresentationInfo): AestheticLintIssue[] {
  const { familiesByScript, unresolved } = collectFontUsage(info);

  const issues: AestheticLintIssue[] = [];
  for (const [script, families] of familiesByScript) {
    if (families.size <= FONT_FAMILY_COUNT_PER_SCRIPT_LIMIT) continue;
    const displayList = Array.from(families.values()).map((value) => value.display);
    issues.push({
      code: 'font_family_inconsistent',
      severity: 'warning',
      confidence: 'medium',
      slides: collectUsageSlides(families.values()),
      evidence: {
        kind: 'font_inventory',
        assessment: 'inconsistent_families',
        script,
        resolvedFamilies: displayList,
        unresolvedFamilies: [],
        familyCount: families.size,
        limit: FONT_FAMILY_COUNT_PER_SCRIPT_LIMIT,
        runCount: Array.from(families.values()).reduce((sum, value) => sum + value.runCount, 0),
      },
    });
  }

  if (unresolved.size > 0) {
    const unresolvedList = Array.from(unresolved.values());
    issues.push({
      code: 'font_unresolved',
      severity: 'warning',
      confidence: 'high',
      slides: collectUsageSlides(unresolvedList),
      evidence: {
        kind: 'font_inventory',
        assessment: 'unresolved_families',
        script: 'unknown',
        resolvedFamilies: [],
        unresolvedFamilies: unresolvedList.map((value) => value.display),
        familyCount: unresolved.size,
        limit: 0,
        runCount: unresolvedList.reduce((sum, value) => sum + value.runCount, 0),
      },
    });
  }

  return issues;
}

/**
 * 字体族替换是确定性渲染事实，即使落地 face 的 bold/italic 与请求一致，也需要单独可观察。
 * 相同 requested -> resolved + script 映射聚合为一条 finding，避免按正文 run 重复刷屏。
 */
export function lintFontFamilySubstitution(
  info: PresentationInfo,
  fontTarget?: FontDeliveryTarget,
): AestheticLintIssue[] {
  const substitutions = new Map<string, {
    firstSlide: number;
    slideNumbers: Set<number>;
    requestedFamily: string;
    resolvedFamily: string;
    script: TextFontScript;
    runCount: number;
  }>();

  for (const slide of info.slides) {
    for (const element of flattenSlideElements(slide.elements)) {
      if (element.paragraphs == null) continue;
      for (const run of element.paragraphs.flatMap((paragraph) => paragraph.runs)) {
        const requestedFamily = run.fontFamily?.trim();
        const resolvedFamily = run.resolvedFontFamily?.trim();
        if (
          run.fontResolution !== 'substituted'
          || run.fontScript == null
          || !requestedFamily
          || !resolvedFamily
          || normalizeFontFamily(requestedFamily) === normalizeFontFamily(resolvedFamily)
          // 目标是 Office 时，本机缺少的 Office 字体只是预览替代；放映端有原字体，不能催 Agent 换成本机字体。
          || (fontTarget === 'office'
            && assessFontDelivery(requestedFamily, fontTarget, run.fontScript).status !== 'unavailable')
        ) {
          continue;
        }
        const key = [
          run.fontScript,
          normalizeFontFamily(requestedFamily),
          normalizeFontFamily(resolvedFamily),
        ].join('\u0000');
        const existing = substitutions.get(key);
        if (existing) {
          existing.runCount += 1;
          existing.slideNumbers.add(slide.number);
          continue;
        }
        substitutions.set(key, {
          firstSlide: slide.number,
          slideNumbers: new Set([slide.number]),
          requestedFamily,
          resolvedFamily,
          script: run.fontScript,
          runCount: 1,
        });
      }
    }
  }

  return [...substitutions.values()].map((substitution) => ({
    code: 'font_family_substituted',
    severity: 'warning',
    confidence: 'high',
    slides: [...substitution.slideNumbers].sort((left, right) => left - right),
    evidence: {
      kind: 'font_resolution',
      difference: 'family',
      requestedFamily: substitution.requestedFamily,
      resolvedFamily: substitution.resolvedFamily,
      requestedStyle: 'unspecified',
      resolvedStyle: 'unspecified',
      script: substitution.script,
      resolution: 'substituted',
      runCount: substitution.runCount,
      firstAffectedSlide: substitution.firstSlide,
    },
  }));
}

/**
 * 生成稿声明的字体在目标放映环境中不存在时报告，按 requested family 聚合。
 * 只看作者声明的 family，不看本机解析结果：本机装了 Songti SC 不代表 Windows 上有。
 */
export function lintFontDelivery(
  info: PresentationInfo,
  fontTarget: FontDeliveryTarget | undefined,
): AestheticLintIssue[] {
  if (fontTarget == null || fontTarget === 'local') return [];
  const missing = new Map<string, {
    requestedFamily: string;
    script: TextFontScript | 'unknown';
    alternatives: readonly string[];
    slideNumbers: Set<number>;
    firstSlide: number;
    runCount: number;
  }>();

  for (const slide of info.slides) {
    for (const element of flattenSlideElements(slide.elements)) {
      if (element.paragraphs == null) continue;
      for (const run of element.paragraphs.flatMap((paragraph) => paragraph.runs)) {
        const requestedFamily = run.fontFamily?.trim();
        if (!requestedFamily || !/\S/u.test(run.text)) continue;
        const assessment = assessFontDelivery(requestedFamily, fontTarget, run.fontScript);
        if (assessment.status !== 'unavailable') continue;
        const key = normalizeFontFamily(requestedFamily);
        const existing = missing.get(key);
        if (existing) {
          existing.runCount += 1;
          existing.slideNumbers.add(slide.number);
          continue;
        }
        missing.set(key, {
          requestedFamily,
          script: run.fontScript ?? 'unknown',
          alternatives: assessment.alternatives,
          slideNumbers: new Set([slide.number]),
          firstSlide: slide.number,
          runCount: 1,
        });
      }
    }
  }

  return [...missing.values()].map((usage) => ({
    code: 'font_not_deliverable',
    severity: 'warning',
    confidence: 'high',
    slides: [...usage.slideNumbers].sort((left, right) => left - right),
    evidence: {
      kind: 'font_delivery',
      target: fontTarget,
      requestedFamily: usage.requestedFamily,
      script: usage.script,
      alternatives: [...usage.alternatives],
      runCount: usage.runCount,
      firstAffectedSlide: usage.firstSlide,
    },
  }));
}

/**
 * 上游已经解析出真实 face 样式时，明确报告请求样式与落地样式的差异。
 * 这是确定性字体事实，不在 quality 层重新解析 family 或猜测字体文件。
 */
export function lintFontStyleSubstitution(info: PresentationInfo): AestheticLintIssue[] {
  const mismatches: Array<{
    slideNumber: number;
    requested: string;
    resolved: string;
    declaredFamily?: string;
    resolvedFamily?: string;
  }> = [];

  for (const slide of info.slides) {
    for (const element of flattenSlideElements(slide.elements)) {
      if (element.paragraphs == null) continue;
      for (const run of element.paragraphs.flatMap((paragraph) => paragraph.runs)) {
        if (run.fontResolution !== 'exact' && run.fontResolution !== 'substituted') continue;
        if (run.resolvedBold == null && run.resolvedItalic == null) continue;
        const requestedBold = run.bold === true;
        const requestedItalic = run.italic === true;
        const resolvedBold = run.resolvedBold ?? requestedBold;
        const resolvedItalic = run.resolvedItalic ?? requestedItalic;
        if (requestedBold === resolvedBold && requestedItalic === resolvedItalic) continue;
        mismatches.push({
          slideNumber: slide.number,
          requested: formatFontStyle(requestedBold, requestedItalic),
          resolved: formatFontStyle(resolvedBold, resolvedItalic),
          declaredFamily: run.fontFamily,
          resolvedFamily: run.resolvedFontFamily,
        });
      }
    }
  }

  const first = mismatches[0];
  if (first == null) return [];
  return [{
    code: 'font_style_substituted',
    severity: 'warning',
    confidence: 'high',
    slides: [...new Set(mismatches.map((mismatch) => mismatch.slideNumber))],
    evidence: {
      kind: 'font_resolution',
      difference: 'style',
      requestedFamily: first.declaredFamily ?? 'unspecified',
      resolvedFamily: first.resolvedFamily ?? 'unspecified',
      requestedStyle: first.requested,
      resolvedStyle: first.resolved,
      script: 'unknown',
      resolution: first.declaredFamily !== first.resolvedFamily ? 'substituted' : 'exact',
      runCount: mismatches.length,
      firstAffectedSlide: first.slideNumber,
    },
  }];
}
