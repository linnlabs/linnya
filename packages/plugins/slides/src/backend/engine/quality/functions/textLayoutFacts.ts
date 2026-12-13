import {
  PPTX_DEFAULT_TEXT_INSET,
  segmentClusters,
  type TextLayoutResult,
} from '@plugin/slides/shared/textLayout';
import type {
  SlideElementTableCellTextInfo,
  SlideElementParagraphInfo,
  SlideElementInfo,
} from '@plugin/slides/shared/presentationInfo';
import type { PositionedElement } from '../definitions/layoutLint.js';

interface SingleGlyphLastLine {
  readonly paragraphIndex: number;
  readonly paragraphLineCount: number;
  readonly orphanText: string;
}

export function findSingleGlyphLastLines(
  paragraphs: readonly SlideElementParagraphInfo[],
  layout: TextLayoutResult,
): SingleGlyphLastLine[] {
  return paragraphs.flatMap((paragraph, paragraphIndex) => {
    const sourceText = paragraph.runs.map((run) => run.text).join('');
    if (sourceText.includes('\n') || countVisibleGraphemes(sourceText) < 3) return [];

    const paragraphLines = layout.lines.filter((line) =>
      line.paragraphIndex === paragraphIndex && visibleLineText(line).length > 0);
    if (paragraphLines.length < 2) return [];

    const orphanText = visibleLineText(paragraphLines[paragraphLines.length - 1]!);
    const orphanClusters = segmentClusters(orphanText).filter((cluster) =>
      !cluster.isForcedBreak && !cluster.isWhitespace);
    if (orphanClusters.length !== 1 || !/[\p{L}\p{N}]/u.test(orphanClusters[0]!.text)) {
      return [];
    }
    return [{
      paragraphIndex,
      paragraphLineCount: paragraphLines.length,
      orphanText: orphanClusters[0]!.text,
    }];
  });
}

function visibleLineText(line: TextLayoutResult['lines'][number]): string {
  return line.slices
    .filter((slice) => slice.kind !== 'inlineBox' && slice.isBulletMarker !== true)
    .map((slice) => slice.kind === 'inlineBox' ? '' : slice.text)
    .join('')
    .trim();
}

function countVisibleGraphemes(text: string): number {
  return segmentClusters(text).filter((cluster) =>
    !cluster.isForcedBreak && !cluster.isWhitespace).length;
}

/** finalized layout 的行宽相对于去除左右 padding 后的内容区，而不是外框宽度。 */
export function resolveFinalTextContentWidth(
  element: PositionedElement,
): number {
  const padding = element.textBody?.padding;
  // 竖排的断行约束是物理高度，诊断的“内容宽”与 maxLineWidth 保持同一方向。
  if (element.textLayout?.writingMode === 'vertical-rl') {
    return Number(Math.max(
      element.position.h - (padding?.top ?? PPTX_DEFAULT_TEXT_INSET.top) - (padding?.bottom ?? PPTX_DEFAULT_TEXT_INSET.bottom),
      0,
    ).toFixed(6));
  }
  return Number(Math.max(
    element.position.w - (padding?.left ?? PPTX_DEFAULT_TEXT_INSET.left) - (padding?.right ?? PPTX_DEFAULT_TEXT_INSET.right),
    0,
  ).toFixed(6));
}

export function resolveTableCellContentWidth(cell: SlideElementTableCellTextInfo): number {
  return Number(Math.max(
    cell.position.w - cell.padding.left - cell.padding.right,
    0,
  ).toFixed(6));
}

export function countRenderedTextLines(layout: NonNullable<SlideElementInfo['textLayout']>): number {
  return layout.lines.filter((line) => line.slices.some(
    (slice) => slice.kind === 'inlineBox'
      || (slice.isBulletMarker !== true && slice.text.length > 0),
  )).length;
}

export function abbreviateText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length <= 40 ? normalized : `${normalized.slice(0, 39)}…`;
}
