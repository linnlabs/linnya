import { measureGeneratedTextHeight, type GeneratedTextHeightMeasurement } from '@plugin/slides/shared/generatedLayoutConstraints';
import { defaultTextMeasureService } from '@linnya/text-measurement-core';
import {
  DEFAULT_TEXT_LINE_SPACING_MULTIPLE,
  PPTX_DEFAULT_TEXT_INSET,
  type TextBoxInsets,
  multipleLineHeightEm,
} from '@plugin/slides/shared/textLayout';
import { readLayoutTextPadding } from './TextBoxSizing';
import type { LayoutTextNode } from './LayoutTypes.js';

const DEFAULT_FONT_SIZE = 10;

export interface IntrinsicTextBoxSize {
  widthInches: number;
  heightInches: number;
}

/**
 * 为 Yoga 暂估没有横向约束的 Text。Worker 不访问系统字体，wrap:none 下探测
 * 宽度不参与断行；Backend 落库前由 engine/text/materializeIntrinsicTextBoxes
 * 用最终排版同源的字形测量物化外框。本结果必须包含实际 inset，但不是持久化宽度。
 */
export function measureIntrinsicTextBox(node: LayoutTextNode): IntrinsicTextBoxSize {
  const padding = readLayoutTextPadding(node.padding) ?? PPTX_DEFAULT_TEXT_INSET;
  const fontSize = node.fontSize ?? DEFAULT_FONT_SIZE;
  const lineSpacing = node.lineHeight
    ?? node.lineSpacing
    ?? DEFAULT_TEXT_LINE_SPACING_MULTIPLE;
  const content = typeof node.content === 'string'
    ? node.content
    : Array.isArray(node.content)
      ? node.content.map((run) => 'text' in run ? run.text : '').join('')
      : '';
  const measurement = defaultTextMeasureService.measure({
    paragraphs: [{ text: content }],
    style: {
      fontFamily: node.fontFamily,
      fontSizePt: fontSize,
      bold: node.fontWeight === 'bold'
        || (typeof node.fontWeight === 'number' && node.fontWeight >= 700)
        || node.bold === true,
      italic: node.fontStyle === 'italic' || node.italic === true,
      lineHeightMultiplier: multipleLineHeightEm(lineSpacing),
      letterSpacingPt: node.letterSpacing,
    },
    box: {
      // wrap:none 时 adapter 只使用该值计算 fitsWidth，不会据此断行。
      widthInches: 1,
      wrap: 'none',
      padding,
    },
    sourceKind: 'generated',
  });

  return {
    widthInches: measurement.maxLineWidthInches
      + padding.left
      + padding.right,
    heightInches: measurement.totalHeightInches,
  };
}

/**
 * 竖排的同步估算：行内方向是物理高度。inlineLimitInches 为外框高度上限，undefined 表示每段一列。
 * 与横排一样只是 Yoga 输入；绝对定位无约束的竖排 Text 由 materializeIntrinsicTextBoxes 物化最终外框。
 */
export function measureVerticalTextBox(node: LayoutTextNode, inlineLimitInches?: number): IntrinsicTextBoxSize {
  const { top, right, bottom, left } = readLayoutTextPadding(node.padding) ?? PPTX_DEFAULT_TEXT_INSET;
  const content = typeof node.content === 'string'
    ? node.content
    : Array.isArray(node.content)
      ? node.content.map((run) => 'text' in run ? run.text : '').join('')
      : '';
  const measurement = defaultTextMeasureService.measure({
    paragraphs: [{ text: content }],
    style: {
      fontFamily: node.fontFamily,
      fontSizePt: node.fontSize ?? DEFAULT_FONT_SIZE,
      bold: node.fontWeight === 'bold'
        || (typeof node.fontWeight === 'number' && node.fontWeight >= 700)
        || node.bold === true,
      italic: node.fontStyle === 'italic' || node.italic === true,
      lineHeightMultiplier: multipleLineHeightEm(node.lineHeight ?? node.lineSpacing ?? DEFAULT_TEXT_LINE_SPACING_MULTIPLE),
      letterSpacingPt: node.letterSpacing,
    },
    box: {
      widthInches: inlineLimitInches ?? 1,
      wrap: inlineLimitInches === undefined ? 'none' : 'word',
      padding: { left: top, right: bottom, top: right, bottom: left },
    },
    sourceKind: 'generated',
  });
  return {
    widthInches: measurement.totalHeightInches,
    heightInches: inlineLimitInches ?? measurement.maxLineWidthInches + top + bottom,
  };
}

/**
 * 为 Yoga 流布局提供同步估高；实际 adapter 由当前运行域装配。
 * 无横向约束的绝对定位 Text 还会经过 Backend 同源尺寸物化，不能用这里判断最终测量来源。
 */
export function estimateTextHeight(
  content: string,
  widthIn: number,
  fontSize: number = DEFAULT_FONT_SIZE,
  lineSpacing: number = DEFAULT_TEXT_LINE_SPACING_MULTIPLE,
  letterSpacing?: number,
  padding?: TextBoxInsets,
): number {
  if (!content || widthIn <= 0) {
    return 0;
  }

  if (defaultTextMeasureService.getPrimaryAdapter().kind === 'heuristic') {
    return measureGeneratedTextHeight(content, widthIn, { source: 'heuristic', fontSizePt: fontSize, lineSpacingMultiple: lineSpacing, letterSpacingPt: letterSpacing, padding });
  }
  return defaultTextMeasureService.measure({
    paragraphs: [{ text: content }],
    style: {
      fontSizePt: fontSize,
      lineHeightMultiplier: multipleLineHeightEm(lineSpacing),
      letterSpacingPt: letterSpacing,
    },
    box: {
      widthInches: widthIn,
      padding,
      wrap: 'word',
    },
    sourceKind: 'generated',
  }).totalHeightInches;
}

/** 非生产的定制测量 adapter 不承诺可在 Renderer 重放，不能伪装成 heuristic。 */
export function readGeneratedTextHeightMeasurement(node: LayoutTextNode): GeneratedTextHeightMeasurement | undefined {
  if (defaultTextMeasureService.getPrimaryAdapter().kind !== 'heuristic') return undefined;
  return { source: 'heuristic', fontSizePt: node.fontSize ?? DEFAULT_FONT_SIZE,
    lineSpacingMultiple: node.lineHeight ?? node.lineSpacing ?? DEFAULT_TEXT_LINE_SPACING_MULTIPLE,
    padding: readLayoutTextPadding(node.padding),
    ...(node.letterSpacing !== undefined ? { letterSpacingPt: node.letterSpacing } : {}),
  };
}
