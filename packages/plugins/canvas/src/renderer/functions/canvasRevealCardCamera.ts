import type { CanvasCamera, CanvasRectangle } from '@plugin/canvas/shared';
import { NO_CANVAS_VIEWPORT_INSETS, type CanvasViewportInsets } from '../kernel/navigation';

/** 离舞台边至少 28px；边上浮着命令条或底栏时离它们再留 12px。 */
const EDGE_MARGIN = 28,
  CHROME_GAP = 12;

/**
 * 键盘选择仅平移必要距离，不把每张卡都fit成不同倍率；长卡优先显露左上正文。
 * “可见”按没被浮层盖住的那一块算：卡片停在命令条或底栏下面等于没显露。
 */
export function canvasRevealCardCamera(input: {
  readonly card: CanvasRectangle;
  readonly camera: CanvasCamera;
  readonly width: number;
  readonly height: number;
  readonly insets?: CanvasViewportInsets;
}): CanvasCamera {
  const { card, camera, width, height } = input,
    insets = input.insets ?? NO_CANVAS_VIEWPORT_INSETS;
  const pad = (inset: number) => Math.max(EDGE_MARGIN, inset > 0 ? inset + CHROME_GAP : 0);
  const marginTop = pad(insets.top),
    marginRight = pad(insets.right),
    marginBottom = pad(insets.bottom),
    marginLeft = pad(insets.left);
  const left = card.x * camera.zoom + camera.x,
    top = card.y * camera.zoom + camera.y;
  const right = left + card.width * camera.zoom,
    bottom = top + card.height * camera.zoom;
  const dx =
    left < marginLeft || card.width * camera.zoom > width - marginLeft - marginRight
      ? marginLeft - left
      : Math.min(0, width - marginRight - right);
  const dy =
    top < marginTop || card.height * camera.zoom > height - marginTop - marginBottom
      ? marginTop - top
      : Math.min(0, height - marginBottom - bottom);
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}
