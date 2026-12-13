import {
  flattenSlideElements,
  type PresentationInfo,
  type SlideElementTextRunInfo,
} from '@plugin/slides/shared/presentationInfo';
import type { TextFontScript } from '@plugin/slides/shared/textFontIdentity';
import { hasDecorativeRole, isChromeTextRole } from '../../SpatialSemantics.js';

export function collectFontUsage(info: PresentationInfo) {
  const familiesByScript = new Map<
    TextFontScript,
    Map<string, AggregatedFontUsage>
  >();
  const unresolved = new Map<string, AggregatedFontUsage>();
  for (const slide of info.slides) {
    for (const element of flattenSlideElements(slide.elements)) {
      if (element.paragraphs == null || isChromeTextRole(element.semanticRole) || hasDecorativeRole(element.semanticRole)) continue;
      for (const run of element.paragraphs.flatMap((paragraph) => paragraph.runs)) {
        collectResolvedFontUsage(run, slide.number, familiesByScript, unresolved);
      }
    }
  }
  return { familiesByScript, unresolved };
}

export function formatFontStyle(bold: boolean, italic: boolean): string {
  return `${bold ? 'bold' : 'regular'} ${italic ? 'italic' : 'upright'}`;
}

function collectResolvedFontUsage(
  run: SlideElementTextRunInfo,
  slideNumber: number,
  familiesByScript: Map<TextFontScript, Map<string, AggregatedFontUsage>>,
  unresolved: Map<string, AggregatedFontUsage>,
): void {
  const declaredFamily = run.fontFamily?.trim();
  if (run.fontResolution === 'unresolved') {
    if (declaredFamily) {
      const key = normalizeFontFamily(declaredFamily);
      const current = unresolved.get(key);
      if (current) {
        current.runCount += 1;
        current.slideNumbers.add(slideNumber);
      } else {
        unresolved.set(key, {
          display: declaredFamily,
          slideNumbers: new Set([slideNumber]),
          runCount: 1,
        });
      }
    }
    return;
  }
  if (run.fontResolution === 'not-ready' || run.fontScript == null) return;
  // 数学/货币符号与上下标数字是中性字形；它们的补字字体不代表正文选了新字体族。
  // 未解析字体仍由上面的分支报告，不能因此隐藏真实缺字。
  if (run.fontResolution === 'substituted' && !/[\p{Letter}\p{Decimal_Number}]/u.test(run.text)) return;

  const resolvedFamily = run.resolvedFontFamily?.trim();
  if (!resolvedFamily) return;
  const key = normalizeFontFamily(resolvedFamily);
  let families = familiesByScript.get(run.fontScript);
  if (!families) {
    families = new Map();
    familiesByScript.set(run.fontScript, families);
  }
  const current = families.get(key);
  if (current) {
    current.runCount += 1;
    current.slideNumbers.add(slideNumber);
  } else {
    families.set(key, {
      display: resolvedFamily,
      slideNumbers: new Set([slideNumber]),
      runCount: 1,
    });
  }
}

interface AggregatedFontUsage {
  readonly display: string;
  readonly slideNumbers: Set<number>;
  runCount: number;
}

export function collectUsageSlides(usages: Iterable<AggregatedFontUsage>): number[] {
  const slides = new Set<number>();
  for (const usage of usages) {
    for (const slideNumber of usage.slideNumbers) slides.add(slideNumber);
  }
  return [...slides].sort((left, right) => left - right);
}

export function normalizeFontFamily(family: string): string {
  return family.toLocaleLowerCase('en-US');
}
