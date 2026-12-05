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
  const above = selection.top - surface.height - 12;
  const below = bottom + 12;
  const top = above >= Math.max(EDGE_GAP, anchor.reservedTop ?? 0) ? above
    : below + surface.height <= viewport.height - EDGE_GAP ? below
      : EDGE_GAP;
  return {
    left: constrain(center - surface.width / 2, surface.width, viewport.width),
    top: constrain(top, surface.height, viewport.height),
  };
}

function constrain(position: number, size: number, viewport: number): number {
  return Math.max(EDGE_GAP, Math.min(position, viewport - EDGE_GAP - size));
}
