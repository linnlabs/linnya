import type { SlideElementInfo } from '@plugin/slides/shared';
import {
  isPresetShapeName,
  resolvePresetShapePath,
  shapePathToPointArray,
  type ResolvedPathShapeGeometry,
  type ResolvedShapeGeometry,
} from '@plugin/slides/shared/shapeGeometry';

export interface SlidePoint {
  readonly x: number;
  readonly y: number;
}

/** `unknown`：几何含曲线或多段子路径，判断不了这一点在不在里面；调用方不能当成“在里面”。 */
export type ShapePointCoverage = 'inside' | 'outside' | 'unknown';

type PositionedShape = SlideElementInfo & { position: NonNullable<SlideElementInfo['position']> };

/**
 * 页面上一点是否落在形状真正画出来的区域里（英寸，页面坐标）。
 *
 * 对比度要回答“文字底下是什么颜色”，外接框不够：圆形编号的四角、三角形的空白处都露出下层。
 * 几何与预览同源：圆按内切椭圆，其余预设按 ECMA-376 展开成多边形；旋转绕盒子中心，与渲染一致。
 * 圆角矩形按整框算，只差四个角，文字取样点落不到那里。
 */
export function shapeCoversPoint(shape: PositionedShape, point: SlidePoint): ShapePointCoverage {
  const { w, h } = shape.position;
  if (w <= 0 || h <= 0) return 'outside';
  const local = toUnrotatedLocal(point, shape.position, shape.rotation ?? 0);
  if (local.x < 0 || local.y < 0 || local.x > w || local.y > h) return 'outside';

  const geometry = resolveShapeVisualGeometry(shape);
  if (geometry == null) return 'unknown';
  if (geometry.type === 'path') return polygonCoverage(geometry, w, h, local);
  switch (geometry.name) {
    case 'rect':
    case 'roundRect':
      return 'inside';
    case 'ellipse': {
      const dx = (local.x - w / 2) / (w / 2);
      const dy = (local.y - h / 2) / (h / 2);
      return dx * dx + dy * dy <= 1 ? 'inside' : 'outside';
    }
    // 直线只有描边，不构成文字的底。
    case 'line':
      return 'outside';
    default: {
      const path = resolvePresetShapePath(geometry.name, w, h);
      if (path == null) throw new Error(`preset geometry ${geometry.name} 缺少几何展开`);
      return polygonCoverage(path, w, h, local);
    }
  }
}

/** RenderModel 带规范化几何；导入稿只有 prstGeom 名称时按同名预设展开，认不出的几何判断不了。 */
export function resolveShapeVisualGeometry(shape: SlideElementInfo): ResolvedShapeGeometry | undefined {
  const visual = shape.shapeVisual;
  if (visual?.geometry) return visual.geometry;
  const kind = visual?.shapeKind;
  return isPresetShapeName(kind) ? { type: 'preset', name: kind } : undefined;
}

/** 页面点在形状自身框里的规范化位置（未旋转时左上 0,0、右下 1,1），供渐变取色。 */
export function shapeNormalizedPoint(shape: PositionedShape, point: SlidePoint): SlidePoint {
  const local = toUnrotatedLocal(point, shape.position, shape.rotation ?? 0);
  return { x: local.x / shape.position.w, y: local.y / shape.position.h };
}

/** 把页面点换到形状未旋转时的局部坐标：渲染绕盒子中心顺时针旋转，这里反转回去。 */
function toUnrotatedLocal(point: SlidePoint, box: PositionedShape['position'], rotationDegrees: number): SlidePoint {
  const dx = point.x - (box.x + box.w / 2);
  const dy = point.y - (box.y + box.h / 2);
  const radians = (-rotationDegrees * Math.PI) / 180;
  return {
    x: dx * Math.cos(radians) - dy * Math.sin(radians) + box.w / 2,
    y: dx * Math.sin(radians) + dy * Math.cos(radians) + box.h / 2,
  };
}

function polygonCoverage(
  geometry: ResolvedPathShapeGeometry,
  width: number,
  height: number,
  point: SlidePoint,
): ShapePointCoverage {
  const flat = shapePathToPointArray(geometry, width, height);
  if (flat == null || flat.length < 6) return 'unknown';
  // 射线法：从该点向右的射线与多边形边相交奇数次即在内部。
  let inside = false;
  for (let index = 0, previous = flat.length - 2; index < flat.length; previous = index, index += 2) {
    const xi = flat[index];
    const yi = flat[index + 1];
    const xj = flat[previous];
    const yj = flat[previous + 1];
    if ((yi > point.y) !== (yj > point.y)
      && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside ? 'inside' : 'outside';
}
