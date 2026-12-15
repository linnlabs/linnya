import type { FloatingToolbarPosition } from '@linnya/renderer-ui';
import type { ElementPropertyAnchor, ElementPropertySize } from '../definitions/elementPropertyToolbar';

const EDGE_GAP = 8;

export function resolveElementPropertyToolbarPosition(
  anchor: ElementPropertyAnchor,
  surface: ElementPropertySize,
): FloatingToolbarPosition | null {
  const { selection, viewport } = anchor;
  const right = selection.left + selection.width;
  const bottom = selection.top + selection.height;
  if (right <= 0 || bottom <= 0 || selection.left >= viewport.width || selection.top >= viewport.height) return null;
  // 以可见部分居中；超大 Frame 或移出画布的子元素不会把工具条带出当前 pane。
  const center = (Math.max(0, selection.left) + Math.min(viewport.width, right)) / 2;
  // 顶部常驻命令条下方才是浮条可放的最高位置；任何回落都不能落进命令条，否则浮条被它盖住点不到。
  const minTop = Math.max(EDGE_GAP, anchor.reservedTop ?? 0);
  const above = selection.top - surface.height - 12;
  // 选区顶部已滚出可视区时，下方位置贴着命令条下沿，离可见部分最近。
  const below = Math.max(minTop, bottom + 12);
  const maxTop = viewport.height - EDGE_GAP - surface.height;
  const top = above >= minTop ? above : below <= maxTop ? below : minTop;
  return {
    left: constrain(center - surface.width / 2, surface.width, viewport.width),
    // 可视区矮到放不下浮条时仍以命令条下沿为准：宁可浮条下沿越出可视区，也不压在命令条下面。
    top: Math.max(minTop, Math.min(top, maxTop)),
  };
}

function constrain(position: number, size: number, viewport: number): number {
  return Math.max(EDGE_GAP, Math.min(position, viewport - EDGE_GAP - size));
}
