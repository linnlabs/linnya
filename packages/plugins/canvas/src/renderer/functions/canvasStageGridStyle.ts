import type { CanvasCamera } from '@plugin/canvas/shared';

/**
 * 画布背景点阵的样式：点距跟随缩放，屏幕上过密时成倍放大；缩得很远时淡出直到不画。
 * 用户关掉点阵时同样不画。
 */
export function canvasStageGridStyle(
  camera: CanvasCamera,
  enabled: boolean
): Record<string, string> {
  const { x, y, zoom } = camera;
  if (!enabled || zoom < 0.22) return { backgroundImage: 'none' };
  let worldStep = 24;
  while (worldStep * zoom < 16) worldStep *= 2;
  const step = worldStep * zoom;
  const alpha = zoom < 0.35 ? Math.max(0, (zoom - 0.22) / 0.13) : 1;
  return {
    '--canvas-grid-step': `${step}px`,
    '--canvas-grid-x': `${((x % step) + step) % step}px`,
    '--canvas-grid-y': `${((y % step) + step) % step}px`,
    '--canvas-grid-alpha': `${Math.round(alpha * 10)}%`,
  };
}
