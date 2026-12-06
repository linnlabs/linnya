import { canvasLineLabelGap, type CanvasEdge } from '../../../../shared';

/** 没有标签时层与层之间的距离。 */
const DEFAULT_LAYER_GAP = 80;

/**
 * 排布里的线带标签时，层与层之间至少放得下最宽的那条标签和它两侧的箭头。
 * 按整次排布统一拉开而不逐层算，免得同一张图里层距忽大忽小。
 */
export function canvasLayoutLayerGap(
  edges: readonly CanvasEdge[],
  direction: 'right' | 'down'
): number {
  const axis = direction === 'right' ? 'horizontal' : 'vertical';
  return edges.reduce(
    (gap, edge) => Math.max(gap, canvasLineLabelGap(edge.label, axis)),
    DEFAULT_LAYER_GAP
  );
}
