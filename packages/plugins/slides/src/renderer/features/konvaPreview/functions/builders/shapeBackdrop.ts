import type { RectConfig } from 'konva/lib/shapes/Rect';
import type { ShapeRenderNode } from '../../../../types/render';
import { INCHES_TO_PX } from '../../../../shared/constants';
import { resolveCornerRadius } from './shapeBuilder';

/** 预览与导出共享采样范围。先拷贝卡片周围三倍标准差内的下层像素，再模糊并按轮廓裁剪。 */
export function rasterizeShapeBackdrop(
  source: HTMLCanvasElement,
  node: ShapeRenderNode,
  originX: number,
  originY: number,
  pixelsPerInch: number,
): HTMLCanvasElement {
  if (!node.backdrop) throw new Error('Missing shape backdrop');
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.round(node.box.w * pixelsPerInch));
  tile.height = Math.max(1, Math.round(node.box.h * pixelsPerInch));
  const ctx = tile.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable');
  const blur = node.backdrop.blur * pixelsPerInch / 72;
  const halo = Math.ceil(3 * blur);
  const x = Math.max(0, Math.floor(originX - halo));
  const y = Math.max(0, Math.floor(originY - halo));
  const right = Math.min(source.width, Math.ceil(originX + tile.width + halo));
  const bottom = Math.min(source.height, Math.ceil(originY + tile.height + halo));
  if (x >= right || y >= bottom) return tile;
  const round = node.geometry.type === 'preset' && node.geometry.name === 'roundRect';
  const radius = resolveCornerRadius(node, node.box.w * INCHES_TO_PX, node.box.h * INCHES_TO_PX, round);
  ctx.beginPath();
  ctx.roundRect(0, 0, tile.width, tile.height, radius * pixelsPerInch / INCHES_TO_PX);
  ctx.clip();
  ctx.filter = `blur(${blur}px)`;
  ctx.drawImage(source, x, y, right - x, bottom - y, x - originX, y - originY, right - x, bottom - y);
  return tile;
}

export function buildShapeBackdropConfig(node: ShapeRenderNode): RectConfig {
  const width = node.box.w * INCHES_TO_PX;
  const height = node.box.h * INCHES_TO_PX;
  return {
    width, height, listening: false, perfectDrawEnabled: false,
    sceneFunc(context) {
      const native = context._context;
      // Konva 的真实矩阵包含编辑器缩放、拖动预览和屏幕 pixelRatio。
      const transform = native.getTransform();
      const tile = rasterizeShapeBackdrop(native.canvas, node, transform.e, transform.f, INCHES_TO_PX * transform.a);
      native.drawImage(tile, 0, 0, width, height);
    },
  };
}
