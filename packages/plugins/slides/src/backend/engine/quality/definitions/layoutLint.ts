import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import type { QualityDiagnosticDraft } from './diagnosticFinding.js';

export type PositionedElement = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };

/** 更小的分配只报告布局空间不足，不能继续把它当作可用的缩放空间。 */
export const ZERO_AXIS_INCHES = 0.001;

export type LayoutLintCode =
  | 'out_of_bounds'
  | 'element_overlap'
  | 'text_decoration_collision'
  | 'origin_stacking'
  | 'text_overflow_risk'
  | 'short_numeric_text_wrapped'
  | 'text_single_glyph_last_line'
  | 'zero_sized_renderable'
  | 'layout_constraint_compressed'
  | 'descendant_outside_computed_parent'
  | 'text_outside_container';

export type LayoutLintIssue = Extract<QualityDiagnosticDraft, { code: LayoutLintCode }>;

export interface LayoutLintReport {
  issueCount: number;
  issues: LayoutLintIssue[];
}
