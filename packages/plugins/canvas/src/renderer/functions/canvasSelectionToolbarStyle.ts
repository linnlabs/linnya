import type { CanvasCamera, CanvasRectangle } from '@plugin/canvas/shared';
import type { CSSProperties } from 'vue';

interface ToolbarGeometry {
  readonly toolbarHeight?: number;
  /** 浮条实测宽度。多选时露出对齐分布，宽度会变，贴边夹取必须按实测值算，不能按单选的估算。 */
  readonly toolbarWidth?: number;
  readonly capsuleBottom?: number;
  readonly viewportHeight?: number;
  /** 其他卡片的世界矩形；浮条尽量不压住它们。 */
  readonly obstacles?: readonly CanvasRectangle[];
}
const overlap = (a: CanvasRectangle, b: CanvasRectangle) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * 浮条默认在选区上方10屏幕px；贴近顶部胶囊，或上方压住其他卡片而下方压得更少时，整体翻到选区下方。
 * 选区完全滚出视口时隐藏，避免浮条孤立悬在空白边缘。
 */
export function canvasSelectionToolbarStyle(
  bounds: CanvasRectangle | null,
  camera: CanvasCamera,
  viewportWidth: number,
  geometry: ToolbarGeometry = {}
): CSSProperties {
  if (!bounds) return { display: 'none' };
  const {
    toolbarHeight = 44,
    toolbarWidth = 440,
    capsuleBottom = 56,
    viewportHeight,
    obstacles = [],
  } = geometry;
  const screenLeft = bounds.x * camera.zoom + camera.x;
  const screenRight = (bounds.x + bounds.width) * camera.zoom + camera.x;
  const screenTop = bounds.y * camera.zoom + camera.y;
  const screenBottom = (bounds.y + bounds.height) * camera.zoom + camera.y;
  if (
    screenRight < 0 ||
    screenLeft > viewportWidth ||
    (viewportHeight !== undefined &&
      viewportHeight > 0 &&
      (screenBottom < 0 || screenTop > viewportHeight))
  )
    return { display: 'none' };
  const above = screenTop - toolbarHeight - 24;
  const below = screenBottom + 24;
  const halfWidth = Math.min(toolbarWidth / 2, Math.max(0, viewportWidth - 24) / 2);
  const center = (screenLeft + screenRight) / 2;
  const left = Math.min(Math.max(12 + halfWidth, center), viewportWidth - 12 - halfWidth);
  const covered = (top: number) => {
    const band = {
      x: left - halfWidth,
      y: top,
      width: halfWidth * 2,
      height: toolbarHeight,
    };
    return obstacles.reduce(
      (sum, card) =>
        sum +
        overlap(band, {
          x: card.x * camera.zoom + camera.x,
          y: card.y * camera.zoom + camera.y,
          width: card.width * camera.zoom,
          height: card.height * camera.zoom,
        }),
      0
    );
  };
  // 顶部胶囊与浮条至少间隔8px；冲突时整体翻到选区下方，不能钳进卡片。
  const capsuleConflict = above < capsuleBottom + 8;
  const coveredAbove = capsuleConflict ? Infinity : covered(above);
  const top = coveredAbove > 0 && covered(below) < coveredAbove ? below : above;
  return { left: `${left}px`, top: `${top}px` };
}
