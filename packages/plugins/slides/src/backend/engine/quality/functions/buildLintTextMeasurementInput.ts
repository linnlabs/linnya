import { resolveLineHeightEm } from '@plugin/slides/shared/textLayout';
import type { SlideElementParagraphInfo } from '@plugin/slides/shared/presentationInfo';
import type { TextMeasureInput } from '@plugin/backend/textMeasurement';
import type { PositionedElement } from '../definitions/layoutLint.js';

function mergeParagraphMetadata(
  paragraphs: SlideElementParagraphInfo[],
): TextMeasureInput['paragraphs'] {
  return paragraphs.map((paragraph) => ({
    text: paragraph.runs.map((run) => run.text).join(''),
    indentInches: paragraph.indentInches,
    spacingBeforePt: paragraph.spacingBeforePt,
    spacingAfterPt: paragraph.spacingAfterPt,
  }));
}

/**
 * 共享的 lint-info 文本测量输入构造器。
 *
 * 仅服务尚未携带最终 TextLayoutResult 的 imported PresentationInfo。generated
 * RenderModel 质量链直接消费 layout.overflow，不再走这条压扁测量路径。
 */
export function buildLintTextMeasurementInput(
  element: PositionedElement,
): TextMeasureInput {
  const fontSizePt = element.textStyle?.fontSize ?? element.fontSize ?? 10;
  const wrap = element.textBody?.wrap === 'none' ? 'none' : 'word';
  const paragraphs = element.paragraphs != null && element.paragraphs.length > 0
    ? mergeParagraphMetadata(element.paragraphs)
    : element.text?.split('\n').map((line) => ({ text: line })) ?? [{ text: '' }];

  return {
    paragraphs,
    style: {
      fontFamily: element.textStyle?.fontFamily,
      fontSizePt,
      bold: element.textStyle?.bold,
      italic: element.textStyle?.italic,
      lineHeightMultiplier: resolveLineHeightEm(element.paragraphs?.[0]?.lineSpacing, fontSizePt),
    },
    box: {
      widthInches: element.position.w,
      heightInches: element.position.h,
      wrap,
      padding: element.textBody?.padding,
    },
    sourceKind: 'imported',
  };
}
