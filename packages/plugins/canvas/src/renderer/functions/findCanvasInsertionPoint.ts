import type { CanvasCard, CanvasPoint } from '@plugin/canvas/shared';

/** 从工具条或同一点连续插入时避开同落点已有卡片，防止原像素完全重叠覆盖。 */
export function findCanvasInsertionPoint(
  anchor: CanvasPoint,
  existing: readonly CanvasCard[],
  step = 28,
  maxSteps = 16
): CanvasPoint {
  const cards = existing.filter(card => card.type !== 'section');
  const occupied = (point: CanvasPoint) =>
    cards.some(card => Math.abs(card.x - point.x) < 20 && Math.abs(card.y - point.y) < 20);
  let candidate = anchor;
  for (let index = 0; index < maxSteps && occupied(candidate); index++) {
    candidate = { x: anchor.x + step * (index + 1), y: anchor.y + step * (index + 1) };
  }
  return candidate;
}
