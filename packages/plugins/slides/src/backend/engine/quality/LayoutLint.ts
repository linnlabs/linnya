import { flattenSlideElements, type PresentationInfo } from '@plugin/slides/shared/presentationInfo';
import type { LayoutLintIssue, LayoutLintReport, PositionedElement } from './definitions/layoutLint.js';
import { lintBounds } from './boundsRules.js';
import { lintTextLayout, lintTableCellTextLayout } from './textLayoutRules.js';
import { lintTextDecorationCollisions, lintOverlaps, lintOriginStacking } from './overlapRules.js';
import { lintGeneratedLayoutConstraints } from './generatedLayoutConstraints.js';
import { lintTextContainerOverflow } from './textContainerOverflow.js';

export type { LayoutLintCode, LayoutLintIssue, LayoutLintReport } from './definitions/layoutLint.js';
export { buildLintTextMeasurementInput } from './functions/buildLintTextMeasurementInput.js';

/** 每页按固定次序收集诊断，避免改变下游按序生成的 finding 编号。 */
export class LayoutLint {
  lint(info: PresentationInfo): LayoutLintReport {
    const issues: LayoutLintIssue[] = [];

    for (const slide of info.slides) {
      const elements = flattenSlideElements(slide.elements).filter(
        (element): element is PositionedElement => Boolean(element.position),
      );

      for (const element of elements) {
        issues.push(...lintBounds(slide.number, info.slideSize, element));
      }

      issues.push(...lintGeneratedLayoutConstraints(slide.number, elements));

      // 文本与 shape 内嵌文本共用最终布局事实；这里不重新测量或改变断行语义。
      const textElements = elements.filter((element) => element.text);
      issues.push(...lintTextLayout(slide.number, textElements));
      issues.push(...lintTableCellTextLayout(
        slide.number,
        elements.filter((element) => element.type === 'table' && element.tableInfo != null),
      ));
      issues.push(...lintTextDecorationCollisions(slide.number, elements));
      issues.push(...lintTextContainerOverflow(slide.number, info.slideSize, elements));

      issues.push(...lintOverlaps(slide.number, elements));
      issues.push(...lintOriginStacking(slide.number, elements));
    }

    return {
      issueCount: issues.length,
      issues,
    };
  }
}
