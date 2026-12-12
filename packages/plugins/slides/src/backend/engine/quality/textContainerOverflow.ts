import { PPTX_DEFAULT_TEXT_INSET, SINGLE_SPACING_LINE_HEIGHT_EM } from '@plugin/slides/shared/textLayout';
import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { DiagnosticSideSchema, type DiagnosticSide } from './definitions/diagnosticValues';
import type { QualityDiagnosticDraft } from './definitions';
import { hasDecorativeRole, isThinDecorativeShape } from './SpatialSemantics.js';
import { buildDiagnosticNodeRef } from './functions/buildDiagnosticNodeRef';
import { buildFinalTextLineOccupancies } from './functions/buildTextLineOccupancy';

type PositionedElement = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };
type TextContainerOverflowIssue = Extract<QualityDiagnosticDraft, { code: 'text_outside_container' }>;

/** 字行越过容器边缘超过约 1px（96dpi）才算，吸收英寸浮点和取整误差。 */
const CONTAINER_OVERFLOW_TOLERANCE_INCHES = 0.01;
/**
 * 行框在行堆叠方向上含行距：单倍行距行高 1.2em，字身上下各留 0.1em，即行框厚度的 1/12。
 * 行距更大时实际留白更多，按 1/12 算只会少放过、不会多放过；越出不到这么多时字身还在形状里，看不出来。
 */
const HALF_LEADING_SHARE = (SINGLE_SPACING_LINE_HEIGHT_EM - 1) / 2 / SINGLE_SPACING_LINE_HEIGHT_EM;
/** 盖住整页 95% 以上的形状是页面底，不当卡片；越出页面另有越界检查。 */
const PAGE_BACKDROP_COVERAGE = 0.95;
/** 填充不透明度到这里以下就看不出边：淡出的影子、光晕、压暗层不算容器。 */
const VISIBLE_EDGE_MIN_ALPHA = 0.1;

/**
 * 文字越出垫在下面的卡片或胶囊：胶囊里的标签折成两行、卡片正文最后一行掉到卡片外。
 *
 * 卡片与文字在 deck.js 里通常是并列的形状和文本框，没有父子约束，文本框按内容自动长高，
 * 所以 Frame 父框检查和文本溢出检查都看不到。这里按“文字锚点落在形状里、形状横向容得下文字内容区”
 * 认出容器，取文字正下方最上层的一个（与对比度取底色的口径一致：圆柱侧面压在底面椭圆上时，字在侧面上），
 * 再用最终字行占位判断有没有越出它的边。
 * Frame 自己的背景与其后代归 generatedLayoutConstraints 管，这里跳过，避免同一处报两次。
 */
export function lintTextContainerOverflow(
  slideNumber: number,
  slideSize: { width: number; height: number },
  elements: readonly PositionedElement[],
): TextContainerOverflowIssue[] {
  const ordered = elements.map((element, index) => ({ element, order: element.zIndex ?? index }));
  const issues: TextContainerOverflowIssue[] = [];

  for (const { element: text, order: textOrder } of ordered) {
    if (text.type !== 'text' || !text.text?.trim() || !text.textLayout) continue;
    if (hasDecorativeRole(text.semanticRole) || text.rotation) continue;
    const lines = buildFinalTextLineOccupancies(text);
    if (lines.length === 0) continue;

    const content = resolveContentSpan(text);
    const container = ordered
      .filter(({ element, order }) => order < textOrder && isContainerCandidate(element, slideSize)
        && element.nodeId !== text.authoringFrameId
        && holdsTextAnchor(element.position, content))
      .reduce<{ element: PositionedElement; order: number } | undefined>(
        (topmost, candidate) => (topmost && topmost.order > candidate.order ? topmost : candidate),
        undefined,
      )?.element;
    if (!container) continue;

    const vertical = text.textLayout.writingMode === 'vertical-rl';
    const lineOverflows = lines.map(({ box: line }) => measureLineOverflow(line, container.position, vertical));
    const overflowSides = DiagnosticSideSchema.options
      .filter((side) => lineOverflows.some((overflows) => overflows.some((overflow) => overflow.side === side)));
    if (overflowSides.length === 0) continue;

    issues.push({
      code: 'text_outside_container',
      severity: 'warning',
      confidence: 'medium',
      slides: [slideNumber],
      evidence: {
        kind: 'container_overflow',
        textNode: buildDiagnosticNodeRef(text),
        containerNode: buildDiagnosticNodeRef(container),
        containerInference: 'anchor_inside_backdrop_shape',
        overflowSides,
        maxOverflowInches: Math.max(...lineOverflows.flat().map((overflow) => overflow.inches)),
        actualLineCount: lines.length,
        overflowLineCount: lineOverflows.filter((overflows) => overflows.length > 0).length,
      },
    });
  }
  return issues;
}

type Box = PositionedElement['position'];

/**
 * 一条字行越出容器的各边。行堆叠方向（横排的上下、竖排的左右）先扣掉半个行距，
 * 另一方向的行框就是字宽，只吸收浮点误差。
 */
function measureLineOverflow(line: Box, box: Box, vertical: boolean): { side: DiagnosticSide; inches: number }[] {
  const leading = (vertical ? line.w : line.h) * HALF_LEADING_SHARE;
  const stackSides: readonly DiagnosticSide[] = vertical ? ['left', 'right'] : ['top', 'bottom'];
  const distance: Record<DiagnosticSide, number> = {
    left: box.x - line.x,
    right: line.x + line.w - (box.x + box.w),
    top: box.y - line.y,
    bottom: line.y + line.h - (box.y + box.h),
  };
  return DiagnosticSideSchema.options
    .filter((side) => distance[side] > Math.max(
      CONTAINER_OVERFLOW_TOLERANCE_INCHES,
      stackSides.includes(side) ? leading : 0,
    ))
    .map((side) => ({ side, inches: distance[side] }));
}

interface ContentSpan {
  readonly left: number;
  readonly right: number;
  /** 排版锚定的那条水平线：顶对齐取内容顶、居中取中线、底对齐取内容底。文本框长高时它不动。 */
  readonly anchorY: number;
}

function resolveContentSpan(text: PositionedElement): ContentSpan {
  const { x, y, w, h } = text.position;
  const padding = text.textBody?.padding ?? PPTX_DEFAULT_TEXT_INSET;
  const verticalAlign = text.textBody?.verticalAlign ?? 'top';
  return {
    left: x + padding.left,
    right: x + w - padding.right,
    anchorY: verticalAlign === 'middle' ? y + h / 2
      : verticalAlign === 'bottom' ? y + h - padding.bottom
        : y + padding.top,
  };
}

/** 边看得见、不是细线、不是整页底、没有旋转的形状才可能是卡片或胶囊。 */
function isContainerCandidate(
  element: PositionedElement,
  slideSize: { width: number; height: number },
): boolean {
  if (element.type !== 'shape' || element.rotation) return false;
  if (!hasVisibleEdge(element)) return false;
  if (isThinDecorativeShape(element.position)) return false;
  return area(element.position) < slideSize.width * slideSize.height * PAGE_BACKDROP_COVERAGE;
}

/** 渐变只要有一端淡到几乎透明，那一侧就没有边（器物脚下的影子、照片上的压暗层）。 */
function hasVisibleEdge(element: PositionedElement): boolean {
  const paint = element.shapeVisual?.paint;
  if (paint == null || paint.type === 'none') return false;
  const nodeAlpha = element.opacity ?? 1;
  const faintestAlpha = paint.type === 'solid'
    ? paint.opacity ?? 1
    : Math.min(...paint.stops.map((stop) => stop.opacity ?? 1));
  return faintestAlpha * nodeAlpha >= VISIBLE_EDGE_MIN_ALPHA;
}

function holdsTextAnchor(box: Box, content: ContentSpan): boolean {
  const tolerance = CONTAINER_OVERFLOW_TOLERANCE_INCHES;
  return content.left >= box.x - tolerance
    && content.right <= box.x + box.w + tolerance
    && content.anchorY >= box.y - tolerance
    && content.anchorY <= box.y + box.h + tolerance;
}

function area(box: Box): number {
  return box.w * box.h;
}
