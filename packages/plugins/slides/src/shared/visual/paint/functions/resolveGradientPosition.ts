import type { GradientPaint, NormalizedPaintPoint } from '../definitions/paint';

/**
 * 元素框内一点（左上 0,0 到右下 1,1）落在渐变的哪个位置，0 是第一个色标端，1 是最后一个色标端。
 *
 * 必须与预览、导出同一套几何，否则检查取到的颜色和用户看到的不是同一处：
 * - 线性：`a:lin scaled="1"`，角度定义在单位正方形里再随盒子拉伸，
 *   位置 = (q - ½)·(cos, sin) / (|cos| + |sin|) + ½（Konva 端点换算见 konvaVisualMapping）；
 * - 径向：按 center / radius 定义的规范化椭圆取距离（见 radialGradientScene）。
 * 超出两端时取端点色，与 Canvas 渐变的延展方式一致，所以结果夹在 0..1。
 */
export function resolveGradientPosition(paint: GradientPaint, point: NormalizedPaintPoint): number {
  if (paint.type === 'linear') {
    const radians = (paint.angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const extent = Math.abs(cos) + Math.abs(sin);
    return clampUnit(((point.x - 0.5) * cos + (point.y - 0.5) * sin) / extent + 0.5);
  }
  const center = paint.center ?? { x: 0.5, y: 0.5 };
  const radius = paint.radius ?? { x: 0.5, y: 0.5 };
  const dx = (point.x - center.x) / radius.x;
  const dy = (point.y - center.y) / radius.y;
  return clampUnit(Math.sqrt(dx * dx + dy * dy));
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}
