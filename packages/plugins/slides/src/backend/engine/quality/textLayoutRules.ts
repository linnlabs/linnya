import type { TextLayoutResult } from '@plugin/slides/shared/textLayout';
import type { SlideElementParagraphInfo } from '@plugin/slides/shared/presentationInfo';
import { defaultTextMeasureService } from '@plugin/backend/textMeasurement';
import type { LayoutLintIssue, PositionedElement } from './definitions/layoutLint.js';
import { buildDiagnosticNodeRef } from './functions/buildDiagnosticNodeRef.js';
import { buildLintTextMeasurementInput } from './functions/buildLintTextMeasurementInput.js';
import {
  findSingleGlyphLastLines,
  resolveFinalTextContentWidth,
  resolveTableCellContentWidth,
  countRenderedTextLines,
  abbreviateText,
} from './functions/textLayoutFacts.js';

export function lintTextLayout(
  slideNumber: number,
  elements: readonly PositionedElement[],
): LayoutLintIssue[] {
  const issues: LayoutLintIssue[] = [];
  for (const element of elements) {
    const text = element.text?.trim();
    if (!text) continue;

    if (element.textLayout) {
      issues.push(...lintFinalizedTextLayout({
        slideNumber,
        element,
        text,
        paragraphs: element.paragraphs ?? [],
        layout: element.textLayout,
        contentWidthInches: resolveFinalTextContentWidth(element),
      }));
      continue;
    }

    const autoFit = element.textBody?.autoFit;
    if (autoFit === 'shrink-text' || autoFit === 'resize-shape') {
      continue;
    }

    const measurementInput = buildLintTextMeasurementInput(element);
    const measurement = defaultTextMeasureService.measure(measurementInput);
    const widthOverflow = measurement.fitsWidth === false;
    const heightOverflow = measurement.fitsHeight === false;

    if (widthOverflow || heightOverflow) {
      issues.push({
        code: 'text_overflow_risk',
        severity: 'warning',
        confidence: 'medium',
        slides: [slideNumber],
        evidence: {
          kind: 'text_layout',
          issue: 'overflow',
          node: buildDiagnosticNodeRef(element),
          textPreview: abbreviateText(text),
          basis: 'estimated',
          actualLineCount: Math.max(1, measurement.lineCount),
          contentWidthInches: element.position.w,
          contentHeightInches: measurement.contentHeightInches,
          maxLineWidthInches: measurement.maxLineWidthInches,
          horizontalOverflow: widthOverflow,
          verticalOverflow: heightOverflow,
          hiddenLineCount: 0,
        },
      });
    }
  }
  return issues;
}

export function lintTableCellTextLayout(
  slideNumber: number,
  tables: readonly PositionedElement[],
): LayoutLintIssue[] {
  return tables.flatMap((table) => table.tableInfo?.cells.flatMap((cell) => {
    const text = cell.text?.trim();
    if (!text || !cell.textLayout) return [];
    return lintFinalizedTextLayout({
      slideNumber,
      element: table,
      text,
      paragraphs: cell.paragraphs,
      layout: cell.textLayout,
      contentWidthInches: resolveTableCellContentWidth(cell),
      tableCell: {
        rowIndex: cell.rowIndex,
        columnIndex: cell.columnIndex,
      },
    });
  }) ?? []);
}

interface FinalizedTextLayoutLintInput {
  readonly slideNumber: number;
  readonly element: PositionedElement;
  readonly text: string;
  readonly paragraphs: readonly SlideElementParagraphInfo[];
  readonly layout: TextLayoutResult;
  readonly contentWidthInches: number;
  readonly tableCell?: {
    readonly rowIndex: number;
    readonly columnIndex: number;
  };
}

function lintFinalizedTextLayout(input: FinalizedTextLayoutLintInput): LayoutLintIssue[] {
  const issues: LayoutLintIssue[] = [];
  const actualLineCount = countRenderedTextLines(input.layout);
  const node = buildDiagnosticNodeRef(input.element);
  const maxLineWidthInches = Math.max(0, ...input.layout.lines.map((line) => line.width));
  const tableCell = input.tableCell == null ? {} : { tableCell: input.tableCell };
  const commonEvidence = {
    kind: 'text_layout' as const,
    node,
    basis: 'finalized' as const,
    advanceSource: input.layout.advanceSource,
    actualLineCount,
    contentWidthInches: input.contentWidthInches,
    contentHeightInches: input.layout.contentHeightInches,
    maxLineWidthInches,
    horizontalOverflow: input.layout.overflow.horizontal,
    verticalOverflow: input.layout.overflow.vertical,
    hiddenLineCount: input.layout.overflow.hiddenLineCount,
    ...tableCell,
  };

  if (/^\d{2,}$/.test(input.text) && actualLineCount > 1) {
    issues.push({
      code: 'short_numeric_text_wrapped',
      severity: 'warning',
      confidence: 'high',
      slides: [input.slideNumber],
      evidence: {
        ...commonEvidence,
        issue: 'short_numeric_wrap',
        textPreview: input.text,
      },
    });
  }

  const hasOverflow = input.layout.overflow.horizontal || input.layout.overflow.vertical;
  if (hasOverflow) {
    issues.push({
      code: 'text_overflow_risk',
      severity: 'warning',
      // finalized 表示已执行布局，不代表字宽来自真实字体。保留风险，按实际来源分档。
      confidence: input.layout.advanceSource === 'heuristic' ? 'medium' : 'high',
      slides: [input.slideNumber],
      evidence: {
        ...commonEvidence,
        issue: 'overflow',
        textPreview: abbreviateText(input.text),
      },
    });
  }

  if (!hasOverflow && !/^\d{2,}$/.test(input.text)) {
    for (const orphan of findSingleGlyphLastLines(input.paragraphs, input.layout)) {
      issues.push({
        code: 'text_single_glyph_last_line',
        severity: 'warning',
        confidence: 'medium',
        slides: [input.slideNumber],
        evidence: {
          ...commonEvidence,
          issue: 'single_glyph_last_line',
          textPreview: abbreviateText(input.text),
          actualLineCount: orphan.paragraphLineCount,
          paragraphIndex: orphan.paragraphIndex,
          orphanText: orphan.orphanText,
        },
      });
    }
  }

  return issues;
}
