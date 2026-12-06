import {
  canvasBounds,
  type CanvasCamera,
  type CanvasPoint,
  type CanvasRectangle,
} from '@plugin/canvas/shared';

/** 小地图上的世界→像素换算：等比缩放后居中，四周留白。 */
export interface CanvasMinimapFrame {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}
export interface CanvasMinimapSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 只按内容外框取景，不把当前视口算进去：否则平移一下整张小地图就要换比例重画。
 * 视口移到内容之外时，视口框随之移出小地图（被裁掉），点小地图即可回到内容。
 */
export function canvasMinimapFrame(
  cards: readonly CanvasRectangle[],
  size: CanvasMinimapSize,
  padding: number
): CanvasMinimapFrame {
  const bounds = canvasBounds(cards) ?? { x: 0, y: 0, width: 1, height: 1 };
  // 只有一张很窄的卡时宽或高可能是 0，按 1 算，避免比例变成无穷大。
  const width = Math.max(1, bounds.width),
    height = Math.max(1, bounds.height);
  const scale = Math.min((size.width - padding * 2) / width, (size.height - padding * 2) / height);
  return {
    scale,
    offsetX: (size.width - width * scale) / 2 - bounds.x * scale,
    offsetY: (size.height - height * scale) / 2 - bounds.y * scale,
  };
}
/** 世界矩形在小地图上的像素矩形。 */
export function canvasMinimapRect(
  frame: CanvasMinimapFrame,
  rect: CanvasRectangle
): CanvasRectangle {
  return {
    x: frame.offsetX + rect.x * frame.scale,
    y: frame.offsetY + rect.y * frame.scale,
    width: rect.width * frame.scale,
    height: rect.height * frame.scale,
  };
}
/** 当前视口（屏幕上的画布区域）在世界坐标里的范围。 */
export function canvasViewportWorldRect(
  camera: CanvasCamera,
  viewport: CanvasMinimapSize
): CanvasRectangle {
  return {
    x: -camera.x / camera.zoom,
    y: -camera.y / camera.zoom,
    width: viewport.width / camera.zoom,
    height: viewport.height / camera.zoom,
  };
}
/** 点小地图上的一点：返回让这一点落到视口正中所需的平移量（屏幕像素），倍率不变。 */
export function canvasMinimapPanTo(
  frame: CanvasMinimapFrame,
  camera: CanvasCamera,
  viewport: CanvasMinimapSize,
  point: CanvasPoint
): { readonly dx: number; readonly dy: number } {
  const world = {
    x: (point.x - frame.offsetX) / frame.scale,
    y: (point.y - frame.offsetY) / frame.scale,
  };
  return {
    dx: viewport.width / 2 - world.x * camera.zoom - camera.x,
    dy: viewport.height / 2 - world.y * camera.zoom - camera.y,
  };
}
