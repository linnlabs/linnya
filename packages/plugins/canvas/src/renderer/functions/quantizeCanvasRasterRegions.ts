import type { CanvasCamera, CanvasRectangle } from '@plugin/canvas/shared';
import { intersectCanvasRegion } from '../kernel/geometry/canvasVisibleRegions';
import { mergeCanvasRegionFragments } from '../kernel/geometry/mergeCanvasRegionFragments';

const RASTER_TILE_WORLD_EDGE = 512;
const MIN_PAN_SCREEN_PX = 2;
const PREFETCH_LEAD_RATIO = 0.5;
const PREFETCH_MIN_LEAD_WORLD = 256;

function tileEdgeForScale(scale: number, maxTextureEdge: number): number {
  const maxWorld = Math.floor(maxTextureEdge / scale);
  if (!Number.isFinite(maxWorld) || maxWorld < 1) return 1;
  return Math.min(RASTER_TILE_WORLD_EDGE, maxWorld);
}

/**
 * 将视口裁出的细条缺片对齐到固定世界格（默认 512px），再严格与未遮挡区域求交：
 * 既避免平移时沿视口边缘逐帧补出 14px 碎条与大量碎片纹理，又绝不向遮挡卡下方的不可见正文扩张，
 * 同时让超长卡按 512px 块增量补图，不会一次性光栅整卡。
 */
export function quantizeCanvasRasterRegions(options: {
  readonly missing: readonly CanvasRectangle[];
  readonly unoccluded: readonly CanvasRectangle[];
  readonly scale: number;
  readonly maxTextureEdge?: number;
}): readonly CanvasRectangle[] {
  const { missing, unoccluded, scale } = options;
  if (!missing.length || !unoccluded.length) return [];
  const edge = tileEdgeForScale(scale, options.maxTextureEdge ?? 4096);
  const seen = new Set<string>();
  const snapped: CanvasRectangle[] = [];
  for (const rect of missing) {
    const x0 = Math.floor(rect.x / edge) * edge;
    const y0 = Math.floor(rect.y / edge) * edge;
    const x1 = Math.ceil((rect.x + rect.width) / edge) * edge;
    const y1 = Math.ceil((rect.y + rect.height) / edge) * edge;
    for (let y = y0; y < y1; y += edge) {
      for (let x = x0; x < x1; x += edge) {
        const key = `${x}:${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cell: CanvasRectangle = { x, y, width: edge, height: edge };
        for (const region of unoccluded) {
          const clipped = intersectCanvasRegion(cell, region);
          if (clipped) snapped.push(clipped);
        }
      }
    }
  }
  return snapped.length > 1 ? mergeCanvasRegionFragments(snapped) : snapped;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function axisLead(velocity: number, span: number): readonly [number, number] {
  const lead = Math.max(PREFETCH_MIN_LEAD_WORLD, span * PREFETCH_LEAD_RATIO);
  if (velocity < -0.5) return [lead, 0];
  if (velocity > 0.5) return [0, lead];
  return [0, 0];
}

/** 根据同倍率平移方向计算前进预取世界矩形；缩放或静止时返回 null。 */
export function resolveCanvasPrefetchViewport(options: {
  readonly previous: CanvasCamera | null;
  readonly current: CanvasCamera;
  readonly width: number;
  readonly height: number;
}): CanvasRectangle | null {
  const { previous, current, width, height } = options;
  if (!previous || current.zoom < 0.3 || previous.zoom !== current.zoom) return null;
  if (width <= 0 || height <= 0) return null;
  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  if (Math.hypot(dx, dy) < MIN_PAN_SCREEN_PX) return null;
  // 相机 x 减小代表视口在世界坐标中向右推进。
  const vw = width / current.zoom;
  const vh = height / current.zoom;
  const [padLeft, padRight] = axisLead(-dx / current.zoom, vw);
  const [padTop, padBottom] = axisLead(-dy / current.zoom, vh);
  if (!padLeft && !padRight && !padTop && !padBottom) return null;
  return {
    x: normalizeZero(-current.x / current.zoom - padLeft),
    y: normalizeZero(-current.y / current.zoom - padTop),
    width: vw + padLeft + padRight,
    height: vh + padTop + padBottom,
  };
}
