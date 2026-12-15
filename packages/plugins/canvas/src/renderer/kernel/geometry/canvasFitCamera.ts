import { canvasBounds, type CanvasCamera, type CanvasRectangle } from '../../../shared';
import {
  NO_CANVAS_VIEWPORT_INSETS,
  type CanvasViewportInsets,
} from '../definitions/canvasViewportInsets';

/** 卡片离舞台边至少留的空；边上有浮层时改为离浮层再留一点，免得紧贴命令条或底栏。 */
const EDGE_MARGIN = 40,
  CHROME_GAP = 16;

/**
 * 把一组矩形整体放进视口没被浮层盖住的部分并居中，最大不超过 100%。
 * 没有浮层的一边照旧留 40px；有浮层的一边留到浮层外再加 16px，取两者大的那个。
 */
export function canvasFitCamera(
  rectangles: readonly CanvasRectangle[],
  viewport: { readonly width: number; readonly height: number },
  insets: CanvasViewportInsets = NO_CANVAS_VIEWPORT_INSETS
): CanvasCamera | null {
  const bounds = canvasBounds(rectangles);
  if (!bounds) return null;
  const pad = (inset: number) => Math.max(EDGE_MARGIN, inset > 0 ? inset + CHROME_GAP : 0);
  const top = pad(insets.top),
    right = pad(insets.right),
    bottom = pad(insets.bottom),
    left = pad(insets.left);
  const zoom = Math.max(
    0.02,
    Math.min(
      1,
      (viewport.width - left - right) / Math.max(1, bounds.width),
      (viewport.height - top - bottom) / Math.max(1, bounds.height)
    )
  );
  return {
    zoom,
    x: left + (viewport.width - left - right - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: top + (viewport.height - top - bottom - bounds.height * zoom) / 2 - bounds.y * zoom,
  };
}
