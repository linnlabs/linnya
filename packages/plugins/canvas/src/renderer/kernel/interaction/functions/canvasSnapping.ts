import type { CanvasCard, CanvasCardId, CanvasPoint, CanvasRectangle } from '../../../../shared';
import type { CanvasGuide } from '../../definitions/canvasKernel';
import type { CanvasSnapAxisTarget, CanvasSnapTargets } from '../../definitions/canvasInteraction';

/** 手势开始时冻结可见候选；超过预算时整次不吸附，不能偏向数组前面的卡。 */
export function createCanvasSnapTargets(
  cards: readonly CanvasCard[],
  ids: readonly CanvasCardId[]
): CanvasSnapTargets | null {
  const selected = new Set(ids),
    moving = cards.filter(card => selected.has(card.id) && !card.locked);
  const candidates = cards.filter(card => !selected.has(card.id));
  if (!moving.length || candidates.length > 3000) return null;
  const x = Math.min(...moving.map(card => card.x)),
    y = Math.min(...moving.map(card => card.y));
  const bounds = {
    x,
    y,
    width: Math.max(...moving.map(card => card.x + card.width)) - x,
    height: Math.max(...moving.map(card => card.y + card.height)) - y,
  };
  return {
    bounds,
    cards: candidates.map(card => ({
      x: card.x,
      y: card.y,
      width: card.width,
      height: card.height,
    })),
    x: candidates.flatMap(card =>
      [card.x, card.x + card.width / 2, card.x + card.width].map(value => ({
        value,
        start: card.y,
        end: card.y + card.height,
      }))
    ),
    y: candidates.flatMap(card =>
      [card.y, card.y + card.height / 2, card.y + card.height].map(value => ({
        value,
        start: card.x,
        end: card.x + card.width,
      }))
    ),
  };
}

function closestTarget(input: {
  readonly positions: readonly number[];
  readonly targets: readonly CanvasSnapAxisTarget[];
  readonly delta: number;
  readonly threshold: number;
}) {
  let correction = input.threshold,
    found: CanvasSnapAxisTarget | null = null;
  for (const position of input.positions)
    for (const target of input.targets) {
      const distance = target.value - position - input.delta;
      if (Math.abs(distance) < Math.abs(correction)) {
        correction = distance;
        found = target;
      }
    }
  return { delta: input.delta + (found ? correction : 0), target: found };
}

type Axis = 'x' | 'y';
const SIZE = { x: 'width', y: 'height' } as const;
const CROSS: Record<Axis, Axis> = { x: 'y', y: 'x' };
interface SpacingTarget {
  /** 移动外框在该轴上的起点应落到的位置。 */
  readonly value: number;
  /** 相等的几段间距：沿轴的起止与画在交叉轴上的位置。 */
  readonly gaps: readonly { readonly start: number; readonly end: number; readonly at: number }[];
}
const far = (box: CanvasRectangle, axis: Axis) => box[axis] + box[SIZE[axis]];
/** 交叉轴上有重叠才算同一排（横向等距看上下是否重叠，纵向看左右）。 */
function sameRow(a: CanvasRectangle, b: CanvasRectangle, axis: Axis): boolean {
  const cross = CROSS[axis];
  return Math.min(far(a, cross), far(b, cross)) > Math.max(a[cross], b[cross]);
}
/** 同一排两张卡重叠部分的中线，间距标注画在这里，正好落在两张卡之间。 */
function rowMiddle(a: CanvasRectangle, b: CanvasRectangle, axis: Axis): number {
  const cross = CROSS[axis];
  return (Math.max(a[cross], b[cross]) + Math.min(far(a, cross), far(b, cross))) / 2;
}
/** 同一排（与 row 交叉轴有重叠）里远端不超过 edge 的最近一张。 */
function nearestBefore(
  cards: readonly CanvasRectangle[],
  row: CanvasRectangle,
  axis: Axis,
  edge: number
): CanvasRectangle | null {
  let found: CanvasRectangle | null = null;
  for (const card of cards)
    if (sameRow(card, row, axis) && far(card, axis) <= edge)
      if (!found || far(card, axis) > far(found, axis)) found = card;
  return found;
}
/** 同一排（与 row 交叉轴有重叠）里近端不小于 edge 的最近一张。 */
function nearestAfter(
  cards: readonly CanvasRectangle[],
  row: CanvasRectangle,
  axis: Axis,
  edge: number
): CanvasRectangle | null {
  let found: CanvasRectangle | null = null;
  for (const card of cards)
    if (sameRow(card, row, axis) && card[axis] >= edge)
      if (!found || card[axis] < found[axis]) found = card;
  return found;
}
/** 夹在两张卡中间：左右两段间距相等。放不下时没有候选。 */
function centeredBetween(
  before: CanvasRectangle,
  after: CanvasRectangle,
  moving: CanvasRectangle,
  axis: Axis
): readonly SpacingTarget[] {
  const size = moving[SIZE[axis]];
  if (after[axis] - far(before, axis) < size) return [];
  const value = (far(before, axis) + after[axis] - size) / 2;
  return [
    {
      value,
      gaps: [
        { start: far(before, axis), end: value, at: rowMiddle(before, moving, axis) },
        { start: value + size, end: after[axis], at: rowMiddle(after, moving, axis) },
      ],
    },
  ];
}
/** 接在前一张后面：间距等于前一张与再前一张的间距。 */
function continueAfter(
  cards: readonly CanvasRectangle[],
  first: CanvasRectangle,
  moving: CanvasRectangle,
  axis: Axis
): readonly SpacingTarget[] {
  const outer = nearestBefore(cards, first, axis, first[axis]);
  if (!outer) return [];
  const value = far(first, axis) + (first[axis] - far(outer, axis));
  return [
    {
      value,
      gaps: [
        { start: far(outer, axis), end: first[axis], at: rowMiddle(outer, first, axis) },
        { start: far(first, axis), end: value, at: rowMiddle(first, moving, axis) },
      ],
    },
  ];
}
/** 放在后一张前面：间距等于后一张与再后一张的间距。 */
function continueBefore(
  cards: readonly CanvasRectangle[],
  first: CanvasRectangle,
  moving: CanvasRectangle,
  axis: Axis
): readonly SpacingTarget[] {
  const outer = nearestAfter(cards, first, axis, far(first, axis));
  if (!outer) return [];
  const value = first[axis] - (outer[axis] - far(first, axis)) - moving[SIZE[axis]];
  return [
    {
      value,
      gaps: [
        { start: value + moving[SIZE[axis]], end: first[axis], at: rowMiddle(first, moving, axis) },
        { start: far(first, axis), end: outer[axis], at: rowMiddle(first, outer, axis) },
      ],
    },
  ];
}
/**
 * 等距候选：移动外框与同一排的邻卡间距，等于邻卡与再外一张的间距，或左右两边间距相等。
 * 只取最近的邻居，不在整排里找等差数列；移动外框只沿该轴平移，交叉轴位置不变，
 * 所以标注的交叉轴位置按当前移动外框算即可。
 */
function spacingTargets(
  cards: readonly CanvasRectangle[],
  moving: CanvasRectangle,
  axis: Axis
): readonly SpacingTarget[] {
  const center = moving[axis] + moving[SIZE[axis]] / 2;
  const before = nearestBefore(cards, moving, axis, center),
    after = nearestAfter(cards, moving, axis, center);
  return [
    ...(before && after ? centeredBetween(before, after, moving, axis) : []),
    ...(before ? continueAfter(cards, before, moving, axis) : []),
    ...(after ? continueBefore(cards, after, moving, axis) : []),
  ];
}
/** 等距标记：每段间距画一条线，两端各一道短竖线，像尺寸标注。 */
function spacingGuides(target: SpacingTarget, axis: Axis, zoom: number): CanvasGuide[] {
  const tick = 4 / zoom,
    point = (along: number, across: number): CanvasPoint =>
      axis === 'x' ? { x: along, y: across } : { x: across, y: along };
  return target.gaps.flatMap(gap => [
    { from: point(gap.start, gap.at), to: point(gap.end, gap.at) },
    { from: point(gap.start, gap.at - tick), to: point(gap.start, gap.at + tick) },
    { from: point(gap.end, gap.at - tick), to: point(gap.end, gap.at + tick) },
  ]);
}
function closestSpacing(
  targets: CanvasSnapTargets,
  movement: CanvasPoint,
  axis: Axis,
  threshold: number
) {
  const moving = {
    ...targets.bounds,
    x: targets.bounds.x + movement.x,
    y: targets.bounds.y + movement.y,
  };
  let best: SpacingTarget | null = null,
    distance = threshold;
  for (const target of spacingTargets(targets.cards, moving, axis)) {
    const offset = target.value - moving[axis];
    if (Math.abs(offset) < Math.abs(distance)) {
      distance = offset;
      best = target;
    }
  }
  return best ? { target: best, distance } : null;
}

export function snapCanvasMovementWithGuides(
  targets: CanvasSnapTargets | null,
  movement: CanvasPoint,
  zoom: number
): { readonly delta: CanvasPoint; readonly guides: readonly CanvasGuide[] } {
  if (!targets) return { delta: movement, guides: [] };
  const { bounds } = targets,
    threshold = 8 / zoom;
  const x = closestTarget({
    positions: [bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width],
    targets: targets.x,
    delta: movement.x,
    threshold,
  });
  const y = closestTarget({
    positions: [bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height],
    targets: targets.y,
    delta: movement.y,
    threshold,
  });
  const guides: CanvasGuide[] = [];
  // 同一轴上等距和边缘对齐都在阈值内时，取修正量小的一方；两种提示不同时画在同一轴上。
  const spaceX = closestSpacing(targets, movement, 'x', threshold),
    spaceY = closestSpacing(targets, movement, 'y', threshold);
  const useSpaceX =
      spaceX && (!x.target || Math.abs(spaceX.distance) < Math.abs(x.delta - movement.x)),
    useSpaceY = spaceY && (!y.target || Math.abs(spaceY.distance) < Math.abs(y.delta - movement.y));
  const delta = {
    x: useSpaceX ? movement.x + spaceX.distance : x.delta,
    y: useSpaceY ? movement.y + spaceY.distance : y.delta,
  };
  if (useSpaceX) guides.push(...spacingGuides(spaceX.target, 'x', zoom));
  if (useSpaceY) guides.push(...spacingGuides(spaceY.target, 'y', zoom));
  if (x.target && !useSpaceX)
    guides.push({
      from: { x: x.target.value, y: Math.min(x.target.start, bounds.y + delta.y) },
      to: { x: x.target.value, y: Math.max(x.target.end, bounds.y + delta.y + bounds.height) },
    });
  if (y.target && !useSpaceY)
    guides.push({
      from: { x: Math.min(y.target.start, bounds.x + delta.x), y: y.target.value },
      to: { x: Math.max(y.target.end, bounds.x + delta.x + bounds.width), y: y.target.value },
    });
  return { delta, guides };
}
