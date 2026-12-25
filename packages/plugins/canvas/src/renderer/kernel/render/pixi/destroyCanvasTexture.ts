import type { CanvasSource, Texture } from 'pixi.js';

/**
 * 销毁一张由二维画布画成的贴图，连画布的像素一起放掉。
 *
 * Pixi 的贴图来源销毁后仍从创建参数里拿着画布，应用又一直记着最后一帧用过的贴图来源。画布的像素存在显卡进程里，
 * 不清零就会随停放的应用留到下一张画布画出新的一帧。
 */
export function destroyCanvasTexture(texture: Texture<CanvasSource>): void {
  const canvas = texture.source.resource;
  texture.destroy(true);
  canvas.width = canvas.height = 0;
}
