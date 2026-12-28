import type { MathFormulaRenderProjection } from '../definitions/mathFormula';

/** 先按原始度量算带安全边的 SVG 尺寸，再按内容区域对齐。缩小系数与输出单位无关。 */
export function resolveBlockFormulaPlacement(
  node: MathFormulaRenderProjection & { readonly box: { readonly w: number; readonly h: number } },
  unitScale = 1,
) {
  const boxWidth = node.box.w * unitScale;
  const boxHeight = node.box.h * unitScale;
  const layoutWidth = Math.max(1, node.contentViewBox.width);
  const nativeScale = node.metrics.advanceWidth * unitScale / layoutWidth;
  const naturalWidth = node.viewBox.width * nativeScale;
  const naturalHeight = node.viewBox.height * nativeScale;
  const scale = Math.min(1, boxWidth / naturalWidth, boxHeight / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  const renderScale = nativeScale * scale;
  const contentWidth = node.contentViewBox.width * renderScale;
  const contentHeight = node.contentViewBox.height * renderScale;
  const contentOffsetX = (node.contentViewBox.x - node.viewBox.x) * renderScale;
  const contentOffsetY = (node.contentViewBox.y - node.viewBox.y) * renderScale;
  const contentX = node.align === 'left'
    ? 0
    : node.align === 'right'
      ? boxWidth - contentWidth
      : (boxWidth - contentWidth) / 2;
  return {
    scale,
    image: {
      x: contentX - contentOffsetX,
      y: (boxHeight - contentHeight) / 2 - contentOffsetY,
      width,
      height,
    },
  };
}
