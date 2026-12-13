import { EMU_PER_INCH } from '@plugin/slides/shared/deckSpec';
import type { LayoutLintIssue, PositionedElement } from './definitions/layoutLint.js';
import { hasDecorativeRole } from './SpatialSemantics.js';
import { buildDiagnosticNodeRef, toRenderableBasis } from './functions/buildDiagnosticNodeRef.js';

/**
 * 页面尺寸在 admission 时按 EMU 取整，节点几何仍是英寸浮点；PPTX 也只保存 EMU。
 * 越界比较给一个 EMU 的容差，避免 13.333in 宽页上的满版元素因取整误差被判越界。
 */
const BOUNDS_TOLERANCE_INCHES = 1 / EMU_PER_INCH;

export function lintBounds(
  slideNumber: number,
  slideSize: { width: number; height: number },
  element: PositionedElement,
): LayoutLintIssue[] {
  const issues: LayoutLintIssue[] = [];
  const { x, y, w, h } = element.position;
  const node = buildDiagnosticNodeRef(element);
  const referenceBox = {
    x: 0,
    y: 0,
    w: slideSize.width,
    h: slideSize.height,
    unit: 'in' as const,
  };
  const margins = {
    left: x,
    right: slideSize.width - (x + w),
    top: y,
    bottom: slideSize.height - (y + h),
  };

  const zeroAxes: Array<'horizontal' | 'vertical'> = [];
  if (w <= 0.001) zeroAxes.push('horizontal');
  if (h <= 0.001) zeroAxes.push('vertical');
  if (zeroAxes.length > 0 && element.type !== 'other') {
    issues.push({
      code: 'zero_sized_renderable',
      severity: 'warning',
      confidence: 'high',
      slides: [slideNumber],
      evidence: {
        kind: 'node_size',
        node,
        zeroAxes,
        renderableBasis: toRenderableBasis(element.type),
        thresholdInches: 0.001,
      },
    });
  }

  const bleed = element.layoutConstraintEvidence?.allowedBleedInches ?? 0;
  const limit = bleed + BOUNDS_TOLERANCE_INCHES;
  const violatedSides: Array<'left' | 'right' | 'top' | 'bottom'> = [];
  if (x < -limit) violatedSides.push('left');
  if (x + w > slideSize.width + limit) violatedSides.push('right');
  if (y < -limit) violatedSides.push('top');
  if (y + h > slideSize.height + limit) violatedSides.push('bottom');
  if (violatedSides.length > 0) {
    issues.push({
      code: 'out_of_bounds',
      severity: hasDecorativeRole(element.semanticRole) ? 'info' : 'warning',
      confidence: 'high',
      slides: [slideNumber],
      evidence: {
        kind: 'node_bounds',
        assessment: 'overflow',
        node,
        referenceBox,
        margins,
        violatedSides,
        thresholdInches: bleed,
        policyId: 'slide_bounds',
        fullBleedAxes: [],
      },
    });
  }

  return issues;
}
