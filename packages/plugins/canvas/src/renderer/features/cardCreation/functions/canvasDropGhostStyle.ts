import type { CanvasCamera } from '@plugin/canvas/shared';
import type { CanvasTreeDropHint } from '../definitions/cardCreation';

/** 拖入文档的落点框：世界外框按相机换成舞台里的像素位置，框的大小随缩放变化，与松手后的卡一样大。 */
export function canvasDropGhostStyle(hint: CanvasTreeDropHint | null, camera: CanvasCamera) {
  if (hint?.kind !== 'document') return null;
  const { rect } = hint;
  return {
    left: `${camera.x + rect.x * camera.zoom}px`,
    top: `${camera.y + rect.y * camera.zoom}px`,
    width: `${rect.width * camera.zoom}px`,
    height: `${rect.height * camera.zoom}px`,
  };
}
