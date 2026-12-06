import type { CanvasCard, CanvasElement, CanvasEndpoint, CanvasPoint } from '@plugin/canvas/shared';
import { canvasTextCreationRectangle } from '../../textCreation';
import { canvasConnectionAnchors, canvasEndpointAt } from './canvasConnectionAnchors';

export type CanvasAnchorSide = 'top' | 'right' | 'bottom' | 'left';

export interface CanvasConnectionLanding {
  readonly point: CanvasPoint;
  readonly target: CanvasCard | null;
  readonly targetSide: CanvasAnchorSide | null;
  readonly snapped: boolean;
}

const QUICK_CREATE_GAP = 64;
const QUICK_CREATE_STEP_Y = 92;
const QUICK_CREATE_STEP_X = 308;
const QUICK_CREATE_MAX_ATTEMPTS = 12;

function rectanglesOverlap(
  a: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  b: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
): boolean {
  return (
    a.x < b.x + b.width + 12 &&
    a.x + a.width + 12 > b.x &&
    a.y < b.y + b.height + 12 &&
    a.y + a.height + 12 > b.y
  );
}

/** 拖动连线靠近目标卡片时吸附到实际落点（指定锚点或面向起点的最近边中点），分区不作为连线目标。 */
export function resolveCanvasConnectionLanding(input: {
  readonly origin: CanvasPoint;
  readonly point: CanvasPoint;
  readonly target: CanvasCard | null;
  readonly zoom: number;
  readonly inset: number;
}): CanvasConnectionLanding {
  const { origin, point, target, zoom, inset } = input;
  if (!target || target.type === 'section')
    return { point, target: null, targetSide: null, snapped: false };
  const borderAnchors = canvasConnectionAnchors(target, 0);
  const resolved = canvasEndpointAt(point, [target], zoom, inset);
  if (resolved.kind === 'card' && resolved.side !== 'auto') {
    const matched = borderAnchors.find(anchor => anchor.side === resolved.side);
    if (matched)
      return {
        point: { x: matched.x, y: matched.y },
        target,
        targetSide: matched.side,
        snapped: true,
      };
  }
  const closest = borderAnchors.reduce((best, candidate) =>
    Math.hypot(candidate.x - origin.x, candidate.y - origin.y) <
    Math.hypot(best.x - origin.x, best.y - origin.y)
      ? candidate
      : best
  );
  return {
    point: { x: closest.x, y: closest.y },
    target,
    targetSide: closest.side,
    snapped: true,
  };
}

/** 点击外置 `+` 按钮时，在对应方向 64px 处计算新卡面向来源的边中点，并沿垂直方向自动错开已有卡片。 */
export function quickCreateConnectedPoint(
  source: CanvasCard,
  side: CanvasAnchorSide,
  cards: readonly CanvasCard[]
): CanvasPoint {
  const base: CanvasPoint =
    side === 'right'
      ? { x: source.x + source.width + QUICK_CREATE_GAP, y: source.y + source.height / 2 }
      : side === 'left'
        ? { x: source.x - QUICK_CREATE_GAP, y: source.y + source.height / 2 }
        : side === 'bottom'
          ? { x: source.x + source.width / 2, y: source.y + source.height + QUICK_CREATE_GAP }
          : { x: source.x + source.width / 2, y: source.y - QUICK_CREATE_GAP };
  const obstacles = cards.filter(card => card.type !== 'section' && card.id !== source.id);
  const from = { kind: 'card' as const, cardId: source.id, side };
  for (let attempt = 0; attempt < QUICK_CREATE_MAX_ATTEMPTS; attempt++) {
    const candidate: CanvasPoint =
      side === 'left' || side === 'right'
        ? { x: base.x, y: base.y + attempt * QUICK_CREATE_STEP_Y }
        : { x: base.x + attempt * QUICK_CREATE_STEP_X, y: base.y };
    const rect = canvasTextCreationRectangle(candidate, from);
    if (!obstacles.some(card => rectanglesOverlap(rect, card))) return candidate;
  }
  return base;
}

/** 根据快照或可见卡定位起点卡片并计算点击 `+` 速建的目标落点。 */
export function resolveQuickCreateTarget(
  from: CanvasEndpoint,
  elements: readonly CanvasElement[],
  visibleCards: readonly CanvasCard[]
): CanvasPoint | null {
  if (from.kind !== 'card' || from.side === 'auto') return null;
  const allCards = elements.filter((el): el is CanvasCard => el.type !== 'edge');
  const pool = allCards.length ? allCards : visibleCards;
  const source = pool.find(card => card.id === from.cardId);
  return source ? quickCreateConnectedPoint(source, from.side, pool) : null;
}
