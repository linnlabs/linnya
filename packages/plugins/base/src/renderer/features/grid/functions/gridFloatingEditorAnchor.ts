import { clamp } from '@linnya/foundation';

export interface FloatingAnchorRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export type OffscreenAnchorEdge = 'top' | 'bottom' | 'left' | 'right';

export interface ResolvedFloatingEditorAnchor {
  readonly offscreen: boolean;
  readonly edge: OffscreenAnchorEdge | null;
  readonly point: { readonly x: number; readonly y: number } | null;
}

/**
 * 虚拟滚动下浮层编辑器的锚点规则（纯函数）：
 * - 只要被编辑格仍在视口主体可见范围内，直接贴着真实单元格 DOM；
 * - 一旦被编辑格滚出视口或被虚拟滚动卸载，不打断编辑会话、不销毁浮层，而是固定到对应侧的视口边缘，
 *   配合“定位回此格”提示让用户可继续完成编辑、跳回原格或按 Esc 放弃。
 */
export function resolveFloatingEditorAnchor(input: {
  readonly cellRect: FloatingAnchorRect | null;
  readonly viewportRect: FloatingAnchorRect;
  readonly headerHeight: number;
  readonly cellRowIndex: number;
  readonly visibleFirstRow: number;
  readonly visibleLastRow: number;
}): ResolvedFloatingEditorAnchor {
  const bodyTop = input.viewportRect.top + input.headerHeight;
  const bodyBottom = input.viewportRect.bottom;
  const bodyLeft = input.viewportRect.left;
  const bodyRight = input.viewportRect.right;

  if (input.cellRect && input.cellRect.width > 0 && input.cellRect.height > 0) {
    const verticallyVisible =
      input.cellRect.bottom > bodyTop + 2 && input.cellRect.top < bodyBottom - 2;
    const horizontallyVisible =
      input.cellRect.right > bodyLeft + 2 && input.cellRect.left < bodyRight - 2;
    if (verticallyVisible && horizontallyVisible) {
      return { offscreen: false, edge: null, point: null };
    }
    const clampedX = clamp(
      input.cellRect.left,
      bodyLeft + 12,
      Math.max(bodyLeft + 12, bodyRight - 12)
    );
    const clampedY = clamp(
      input.cellRect.top,
      bodyTop + 8,
      Math.max(bodyTop + 8, bodyBottom - 8)
    );
    if (!verticallyVisible) {
      const edge: OffscreenAnchorEdge = input.cellRect.bottom <= bodyTop + 2 ? 'top' : 'bottom';
      return {
        offscreen: true,
        edge,
        point: { x: clampedX, y: edge === 'top' ? bodyTop + 4 : bodyBottom - 4 },
      };
    }
    const edge: OffscreenAnchorEdge = input.cellRect.right <= bodyLeft + 2 ? 'left' : 'right';
    return {
      offscreen: true,
      edge,
      point: { x: edge === 'left' ? bodyLeft + 12 : bodyRight - 12, y: clampedY },
    };
  }

  // DOM 已被虚拟滚动回收：按编辑行号与当前可见行区间判断是滚到了上方还是下方。
  const edge: OffscreenAnchorEdge =
    input.cellRowIndex < input.visibleFirstRow
      ? 'top'
      : input.cellRowIndex > input.visibleLastRow
        ? 'bottom'
        : 'top';
  return {
    offscreen: true,
    edge,
    point: {
      x: bodyLeft + Math.min(24, Math.max(8, input.viewportRect.width * 0.05)),
      y: edge === 'top' ? bodyTop + 4 : bodyBottom - 4,
    },
  };
}
