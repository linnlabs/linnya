import type { CanvasPoint } from '@plugin/canvas/shared';
import type { CanvasOpenPlacementInput } from '../definitions/canvasPlacement';

/** 新元素与已有元素之间至少留出的空隙（世界坐标），与外置“+”速建的避让间距同一量级。 */
const CANVAS_PLACEMENT_GAP = 24;
/** 从中心向外最多试几圈格位；再远就离开用户正在看的地方了。 */
const CANVAS_PLACEMENT_RINGS = 6;

/**
 * 工具条插入（没有指定落点）时，在视口中心附近找一块不压住已有元素的空地，返回新元素左上角。
 *
 * 以“新元素尺寸 + 间距”为格宽，从中心那一格开始由近到远逐格试，同距离时先下后上、先右后左，
 * 所以连续插入会在第一张旁边依次排开，而不是像旧做法那样每张只错开 28px、互相压住。
 * 先只在视口内找；视口里没有空地再放宽到视口外；附近几圈都满了才退回中心。
 * 拖放、粘贴、右键菜单这类用户指定了落点的插入不走这里，仍放在指定处。
 */
export function findCanvasOpenPlacement(input: CanvasOpenPlacementInput): CanvasPoint {
  const { center, size, obstacles, visible } = input;
  const origin = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const stepX = size.width + CANVAS_PLACEMENT_GAP,
    stepY = size.height + CANVAS_PLACEMENT_GAP;
  const cells = canvasPlacementCells(CANVAS_PLACEMENT_RINGS, stepX, stepY).map(([column, row]) => ({
    x: origin.x + column * stepX,
    y: origin.y + row * stepY,
  }));
  const open = (point: CanvasPoint) =>
    !obstacles.some(
      obstacle =>
        point.x < obstacle.x + obstacle.width + CANVAS_PLACEMENT_GAP &&
        point.x + size.width + CANVAS_PLACEMENT_GAP > obstacle.x &&
        point.y < obstacle.y + obstacle.height + CANVAS_PLACEMENT_GAP &&
        point.y + size.height + CANVAS_PLACEMENT_GAP > obstacle.y
    );
  const inside = (point: CanvasPoint) =>
    point.x >= visible.x &&
    point.y >= visible.y &&
    point.x + size.width <= visible.x + visible.width &&
    point.y + size.height <= visible.y + visible.height;
  return cells.find(point => inside(point) && open(point)) ?? cells.find(open) ?? origin;
}

/** 以中心格为原点、按世界距离排序的格位；同距离先下后上、先右后左，结果稳定可测。 */
function canvasPlacementCells(
  rings: number,
  stepX: number,
  stepY: number
): readonly (readonly [number, number])[] {
  const cells: [number, number][] = [];
  for (let column = -rings; column <= rings; column++)
    for (let row = -rings; row <= rings; row++) cells.push([column, row]);
  const distance = ([column, row]: readonly [number, number]) =>
    Math.hypot(column * stepX, row * stepY);
  return cells.sort((a, b) => distance(a) - distance(b) || b[1] - a[1] || b[0] - a[0]);
}
