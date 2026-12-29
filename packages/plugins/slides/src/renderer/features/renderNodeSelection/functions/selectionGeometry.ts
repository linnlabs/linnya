import type {
  RenderNodeSelectionPoint,
  RenderNodeSelectionRect,
} from '../definitions/renderNodeSelectionTypes';

export function normalizeRect(rect: RenderNodeSelectionRect): RenderNodeSelectionRect {
  const x1 = Math.min(rect.x, rect.x + rect.w);
  const y1 = Math.min(rect.y, rect.y + rect.h);
  const x2 = Math.max(rect.x, rect.x + rect.w);
  const y2 = Math.max(rect.y, rect.y + rect.h);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function rectFromPoints(
  anchor: RenderNodeSelectionPoint,
  focus: RenderNodeSelectionPoint,
): RenderNodeSelectionRect {
  return normalizeRect({
    x: anchor.x,
    y: anchor.y,
    w: focus.x - anchor.x,
    h: focus.y - anchor.y,
  });
}

export function rectToPolygon(
  rect: RenderNodeSelectionRect,
): readonly RenderNodeSelectionPoint[] {
  const normalized = normalizeRect(rect);
  return [
    { x: normalized.x, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y },
    { x: normalized.x + normalized.w, y: normalized.y + normalized.h },
    { x: normalized.x, y: normalized.y + normalized.h },
  ];
}

export function rectsIntersect(
  left: RenderNodeSelectionRect,
  right: RenderNodeSelectionRect,
): boolean {
  const a = normalizeRect(left);
  const b = normalizeRect(right);
  return a.x <= b.x + b.w
    && a.x + a.w >= b.x
    && a.y <= b.y + b.h
    && a.y + a.h >= b.y;
}

export function pointInRect(
  point: RenderNodeSelectionPoint,
  rect: RenderNodeSelectionRect,
): boolean {
  return point.x >= rect.x
    && point.x <= rect.x + rect.w
    && point.y >= rect.y
    && point.y <= rect.y + rect.h;
}
