import type { SlideBox } from '@plugin/slides/shared/deckSpec';
import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import { applyMatrix, polygonBounds, projectBoxCorners, resolveBoxMatrix } from '@plugin/slides/shared/render-geometry';
import { resolvePresetShapePath, shapePathToPointArray } from '@plugin/slides/shared/shapeGeometry';
import { resolveShapeVisualGeometry } from './shapeCoversPoint';

export function resolvePageMargins(box: SlideBox, page: { width: number; height: number }) {
  return { left: box.x, right: page.width - (box.x + box.w), top: box.y, bottom: page.height - (box.y + box.h) };
}

/** 页边判断用页面坐标范围。此处不改原框，否则旋转后的细线也会变成有面积的遮挡物。 */
export function resolvePageBounds(element: SlideElementInfo, box: SlideBox): SlideBox {
  if (!element.rotation) return box;
  const matrix = resolveBoxMatrix(box, element.rotation);
  const { w, h } = box;
  const geometry = resolveShapeVisualGeometry(element);
  // 内切椭圆不会占到选区四角。投影极值是两条半轴在该方向分量的平方和开方。
  if (geometry?.type === 'preset' && geometry.name === 'ellipse') {
    const center = applyMatrix(matrix, { x: w / 2, y: h / 2 });
    const rx = Math.hypot(matrix.a * w, matrix.c * h) / 2;
    const ry = Math.hypot(matrix.b * w, matrix.d * h) / 2;
    return { x: center.x - rx, y: center.y - ry, w: 2 * rx, h: 2 * ry };
  }
  if (geometry?.type === 'preset' && geometry.name === 'line') {
    return polygonBounds([applyMatrix(matrix, { x: 0, y: 0 }), applyMatrix(matrix, { x: w, y: h })]);
  }
  if (geometry && w > 0 && h > 0) {
    const path = geometry.type === 'path' ? geometry : resolvePresetShapePath(geometry.name, w, h);
    const points = path && shapePathToPointArray(path, w, h);
    if (points) {
      const projected = [];
      for (let i = 0; i < points.length; i += 2) {
        projected.push(applyMatrix(matrix, { x: points[i], y: points[i + 1] }));
      }
      return polygonBounds(projected);
    }
  }
  return polygonBounds(projectBoxCorners(matrix, box));
}
