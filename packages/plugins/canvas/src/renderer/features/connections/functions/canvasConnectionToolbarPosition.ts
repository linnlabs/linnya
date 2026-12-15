import type { CanvasPoint, CanvasRectangle } from '@plugin/canvas/shared';

const overlaps = (a: CanvasRectangle, b: CanvasRectangle) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
function lineIntersects(rectangle: CanvasRectangle, from: CanvasPoint, to: CanvasPoint): boolean {
  let low = 0,
    high = 1;
  for (const axis of ['x', 'y'] as const) {
    const delta = to[axis] - from[axis],
      start = rectangle[axis],
      end = start + (axis === 'x' ? rectangle.width : rectangle.height);
    if (!delta) {
      if (from[axis] < start || from[axis] > end) return false;
      continue;
    }
    const first = (start - from[axis]) / delta,
      last = (end - from[axis]) / delta;
    low = Math.max(low, Math.min(first, last));
    high = Math.min(high, Math.max(first, last));
    if (low > high) return false;
  }
  return true;
}
const overlapArea = (a: CanvasRectangle, b: CanvasRectangle) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const MARGIN = 8;
const clampAxis = (value: number, size: number, limit: number) =>
  Math.max(MARGIN, Math.min(value, limit - size - MARGIN));

/**
 * 与线中点共同投影；按约定上/下/右/左尝试三档间距，避免盖住卡、线和标签。
 *
 * 上下两侧的候选沿水平方向收进视口、左右两侧沿垂直方向收进视口：线中点贴着舞台边时
 * （例如“跳到起点”后），居中放会伸出舞台，平移进来往往就是空地；只有在离开方向上放不下才放弃这一侧。
 * 视口里实在找不到不压东西的位置（卡片铺满视口）时允许遮盖，取压住卡片与标签面积最小的候选，
 * 同样小时按上/下/右/左的约定顺序。
 */
export function canvasConnectionToolbarPosition(input: {
  readonly midpoint: CanvasPoint;
  readonly size: { readonly width: number; readonly height: number };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly cards: readonly CanvasRectangle[];
  readonly line: readonly CanvasPoint[];
  readonly label: CanvasRectangle | null;
}): CanvasPoint {
  const { midpoint: point, size, viewport } = input;
  const gaps = [14, 40, 80];
  const across = (x: number) => clampAxis(x, size.width, viewport.width),
    along = (y: number) => clampAxis(y, size.height, viewport.height);
  const candidates = [
    ...gaps.map(gap => ({ x: across(point.x - size.width / 2), y: point.y - size.height - gap })),
    ...gaps.map(gap => ({ x: across(point.x - size.width / 2), y: point.y + gap })),
    ...gaps.map(gap => ({ x: point.x + gap, y: along(point.y - size.height / 2) })),
    ...gaps.map(gap => ({ x: point.x - size.width - gap, y: along(point.y - size.height / 2) })),
  ].filter(
    candidate =>
      candidate.x >= MARGIN &&
      candidate.y >= MARGIN &&
      candidate.x + size.width <= viewport.width - MARGIN &&
      candidate.y + size.height <= viewport.height - MARGIN
  );
  const covered = (candidate: CanvasPoint) => {
    const rectangle = { ...candidate, ...size };
    return (
      input.cards.reduce((sum, card) => sum + overlapArea(rectangle, card), 0) +
      (input.label ? overlapArea(rectangle, input.label) : 0)
    );
  };
  const available = candidates.find(candidate => {
    const rectangle = { ...candidate, ...size };
    if (
      input.cards.some(card => overlaps(rectangle, card)) ||
      (input.label && overlaps(rectangle, input.label))
    )
      return false;
    return !input.line
      .slice(1)
      .some((point, index) => lineIntersects(rectangle, input.line[index], point));
  });
  if (available) return available;
  const fallback = candidates.reduce<CanvasPoint | null>(
    (best, candidate) => (best && covered(best) <= covered(candidate) ? best : candidate),
    null
  );
  // 视口比浮条还小时没有候选，只能贴着左上角。
  return fallback ?? { x: MARGIN, y: MARGIN };
}
