import { describe, expect, it } from 'vitest';
import {
  quantizeCanvasRasterRegions,
  resolveCanvasPrefetchViewport,
} from '../quantizeCanvasRasterRegions';

describe('quantizeCanvasRasterRegions', () => {
  it('将视口边缘 14px 细条对齐为整张 512px 固定块，避免平移时逐帧碎条重栅', () => {
    const regions = quantizeCanvasRasterRegions({
      missing: [{ x: 0, y: 0, width: 14, height: 180 }],
      unoccluded: [{ x: 0, y: 0, width: 280, height: 180 }],
      scale: 2,
    });
    expect(regions).toEqual([{ x: 0, y: 0, width: 280, height: 180 }]);
  });

  it('严格裁切在未遮挡区域内，绝不向被上层卡片盖住的区域扩张', () => {
    const regions = quantizeCanvasRasterRegions({
      missing: [{ x: 0, y: 0, width: 20, height: 180 }],
      unoccluded: [{ x: 0, y: 0, width: 150, height: 180 }],
      scale: 2,
    });
    expect(regions).toEqual([{ x: 0, y: 0, width: 150, height: 180 }]);
  });

  it('长卡只按 512px 世界格增量补图，不一次光栅整张超长卡', () => {
    const regions = quantizeCanvasRasterRegions({
      missing: [{ x: 0, y: 520, width: 360, height: 20 }],
      unoccluded: [{ x: 0, y: 0, width: 360, height: 3600 }],
      scale: 2,
    });
    expect(regions).toEqual([{ x: 0, y: 512, width: 360, height: 512 }]);
  });
});

describe('resolveCanvasPrefetchViewport', () => {
  it('同倍率向右平移时沿前进方向扩展预取矩形，缩放或静止返回 null', () => {
    const ahead = resolveCanvasPrefetchViewport({
      previous: { x: 0, y: 0, zoom: 1 },
      current: { x: -20, y: 0, zoom: 1 },
      width: 1000,
      height: 600,
    });
    expect(ahead).toEqual({ x: 20, y: 0, width: 1500, height: 600 });

    expect(
      resolveCanvasPrefetchViewport({
        previous: { x: 0, y: 0, zoom: 1 },
        current: { x: -20, y: 0, zoom: 1.2 },
        width: 1000,
        height: 600,
      })
    ).toBeNull();

    expect(
      resolveCanvasPrefetchViewport({
        previous: { x: 0, y: 0, zoom: 0.2 },
        current: { x: -20, y: 0, zoom: 0.2 },
        width: 1000,
        height: 600,
      })
    ).toBeNull();
  });
});
