import type { PositionedElement } from '../definitions/layoutLint.js';
import { intersectionBox, smallerBoxCoveredRatio, type SpatialComparable } from '../SpatialSemantics.js';
import { buildFinalTextLineOccupancies } from './buildTextLineOccupancy.js';

/** 同锚点按定位关系判断。仅逐对重叠检查额外区分半透明填充。 */
export function toSpatialComparable(element: PositionedElement): SpatialComparable {
  return {
    nodeId: element.nodeId ?? element.elementId,
    parentNodeId: element.parentNodeId,
    authoringFrameId: element.authoringFrameId,
    rotation: element.rotation,
    kind: element.type,
    box: element.position,
    zIndex: element.zIndex,
    opacity: element.opacity,
    semanticRole: element.semanticRole,
  };
}

export function findDecorationCollision(decoration: PositionedElement, textElement: PositionedElement) {
  return buildFinalTextLineOccupancies(textElement)
    .map((line) => ({ line, intersection: intersectionBox(decoration.position, line.box) }))
    .find((entry) => entry.intersection != null
      && smallerBoxCoveredRatio(decoration.position, entry.line.box) >= 0.05);
}

/** 展示用大字（书法字、巨型数字）常与正文有意压叠；字号相差这么多时不认定为误撞。 */
const DISPLAY_TEXT_SIZE_RATIO = 2.5;
const FAINT_TEXT_OPACITY = 0.5;

/**
 * 两段文字最终字行的相交。行盒含行距留白，只有交叠超过行粗细的四分之一才算字形真的压上。
 * certain=false 表示一方是淡字或字号悬殊，可能是有意的水印 / 展示字压叠。
 */
export function findTextLineCollision(
  left: PositionedElement,
  right: PositionedElement,
): { intersection: { x: number; y: number; w: number; h: number }; certain: boolean } | undefined {
  if (!left.text?.trim() || !right.text?.trim() || !left.textLayout || !right.textLayout) return undefined;
  const rightLines = buildFinalTextLineOccupancies(right);
  for (const leftLine of buildFinalTextLineOccupancies(left)) {
    for (const rightLine of rightLines) {
      const intersection = intersectionBox(leftLine.box, rightLine.box);
      if (!intersection) continue;
      const thickness = Math.min(
        Math.min(leftLine.box.w, leftLine.box.h),
        Math.min(rightLine.box.w, rightLine.box.h),
      );
      if (intersection.w < thickness / 4 || intersection.h < thickness / 4) continue;
      return { intersection, certain: !isFaintText(left) && !isFaintText(right) && !hasDisplaySizeGap(left, right) };
    }
  }
  return undefined;
}

function isFaintText(element: PositionedElement): boolean {
  return (element.opacity ?? 1) * (element.textOpacity ?? 1) <= FAINT_TEXT_OPACITY;
}

function hasDisplaySizeGap(left: PositionedElement, right: PositionedElement): boolean {
  const leftSize = effectiveFontSize(left);
  const rightSize = effectiveFontSize(right);
  if (!leftSize || !rightSize) return false;
  return Math.max(leftSize, rightSize) / Math.min(leftSize, rightSize) >= DISPLAY_TEXT_SIZE_RATIO;
}

function effectiveFontSize(element: PositionedElement): number | undefined {
  return element.fontSize == null ? undefined : element.fontSize * (element.textLayout?.appliedFontScale ?? 1);
}
