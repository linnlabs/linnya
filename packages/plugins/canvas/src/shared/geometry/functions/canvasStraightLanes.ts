import type { CanvasEdge, CanvasEdgeId } from '../../model/definitions/canvasElement';
import type { CanvasPoint } from '../definitions/canvasGeometry';

/** 同一对卡之间第 index 条（共 count 条）直线；flip 表示这条线的方向与卡片对的规范方向相反。 */
export interface CanvasStraightLane {
  readonly index: number;
  readonly count: number;
  readonly flip: boolean;
}
/** 纸面矩形：中心与半宽半高（已扣掉纸面内缩）。 */
export interface CanvasPaperBox {
  readonly x: number;
  readonly y: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/** 相邻两道直线的间距（世界单位）；纸面太窄时按纸宽收窄。 */
const LANE_SPACING = 12;

/**
 * 同一对卡之间的多条直线分道：否则它们都走两卡中心连线，重合成一条。
 * 分道只看拓扑（哪些直线连着同一对卡），与卡片位置无关，拖动卡片不会让线换道。
 */
export function assignCanvasStraightLanes(
  edges: readonly CanvasEdge[]
): ReadonlyMap<CanvasEdgeId, CanvasStraightLane> {
  const pairs = new Map<string, { edge: CanvasEdge; flip: boolean }[]>();
  for (const edge of edges) {
    if (edge.lineStyle !== 'straight') continue;
    if (edge.from.kind !== 'card' || edge.to.kind !== 'card') continue;
    const from = edge.from.cardId,
      to = edge.to.cardId;
    if (from === to) continue;
    // 正反两个方向的线属于同一对卡；规范方向取 id 较小的一端出发。
    const flip = from > to,
      key = flip ? `${to}\n${from}` : `${from}\n${to}`;
    const pair = pairs.get(key);
    if (pair) pair.push({ edge, flip });
    else pairs.set(key, [{ edge, flip }]);
  }
  const lanes = new Map<CanvasEdgeId, CanvasStraightLane>();
  for (const pair of pairs.values()) {
    if (pair.length < 2) continue;
    pair.sort((a, b) => (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : 0));
    pair.forEach(({ edge, flip }, index) =>
      lanes.set(edge.id, { index, count: pair.length, flip })
    );
  }
  return lanes;
}

/** 分道直线的两端：两卡中心连线沿法向整体平移，再停在各自纸面边上；两卡中心重合时没有方向，返回 null。 */
export function canvasStraightLanePoints(
  from: CanvasPaperBox,
  to: CanvasPaperBox,
  lane: CanvasStraightLane
): readonly [CanvasPoint, CanvasPoint] | null {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    length = Math.hypot(dx, dy);
  if (!length) return null;
  const direction = { x: dx / length, y: dy / length },
    normal = { x: -direction.y, y: direction.x };
  // 平移不能超出较窄那张纸在法向上的宽度，否则最外侧的线会擦着纸角或落到纸外。
  const reach = Math.min(support(from, normal), support(to, normal)) * 0.6;
  const spacing = Math.min(LANE_SPACING, (reach * 2) / (lane.count - 1));
  const offset = (lane.index - (lane.count - 1) / 2) * spacing * (lane.flip ? -1 : 1);
  const start = exit(
    { x: from.x + normal.x * offset, y: from.y + normal.y * offset },
    direction,
    from
  );
  const end = exit(
    { x: to.x + normal.x * offset, y: to.y + normal.y * offset },
    { x: -direction.x, y: -direction.y },
    to
  );
  return [start, end];
}
/**
 * 分道线的标签位置（沿线的比例）：几条线只隔十几像素，标签都放正中会叠成一摞，
 * 所以按道次沿线前后错开。按卡片对的规范方向排，反向的线换算回自己的方向。
 */
export function canvasStraightLaneLabelFraction(lane: CanvasStraightLane): number {
  const step = Math.min(0.2, 0.5 / lane.count);
  const along = 0.5 + (lane.index - (lane.count - 1) / 2) * step;
  return lane.flip ? 1 - along : along;
}
function support(box: CanvasPaperBox, normal: CanvasPoint): number {
  return box.halfWidth * Math.abs(normal.x) + box.halfHeight * Math.abs(normal.y);
}
/** 从纸面内一点沿方向走到纸边。 */
function exit(point: CanvasPoint, direction: CanvasPoint, box: CanvasPaperBox): CanvasPoint {
  const along = (position: number, center: number, half: number, step: number) =>
    step > 0
      ? (center + half - position) / step
      : step < 0
        ? (center - half - position) / step
        : Infinity;
  const t = Math.min(
    along(point.x, box.x, box.halfWidth, direction.x),
    along(point.y, box.y, box.halfHeight, direction.y)
  );
  return { x: point.x + direction.x * t, y: point.y + direction.y * t };
}
