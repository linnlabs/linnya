import type { RenderBox } from '../renderModel';
import { resolveBoxRotation } from './boxRotation';

type Box = Pick<RenderBox, 'x' | 'y' | 'w' | 'h'>;
type Point = Readonly<Pick<Box, 'x' | 'y'>>;

export interface BoxMatrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const IDENTITY_MATRIX: BoxMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function identityMatrix(): BoxMatrix {
  return IDENTITY_MATRIX;
}

export function multiplyMatrix(
  left: BoxMatrix,
  right: BoxMatrix,
): BoxMatrix {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

export function translateMatrix(x: number, y: number): BoxMatrix {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function rotateMatrix(degrees: number): BoxMatrix {
  if (degrees === 0) return IDENTITY_MATRIX;
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

export function invertMatrix(matrix: BoxMatrix): BoxMatrix | null {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(determinant) <= Number.EPSILON) return null;
  return {
    a: matrix.d / determinant,
    b: -matrix.b / determinant,
    c: -matrix.c / determinant,
    d: matrix.a / determinant,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) / determinant,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) / determinant,
  };
}

export function applyMatrix(
  matrix: BoxMatrix,
  point: Point,
): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  };
}

// 子节点坐标以父组左上角为原点，必须在父组矩阵上组合，不能把各层偏移直接相加。
export function resolveBoxMatrix(box: Box, rotation = 0, parentMatrix = IDENTITY_MATRIX): BoxMatrix {
  const transform = resolveBoxRotation(box, rotation);
  return multiplyMatrix(
    multiplyMatrix(
      multiplyMatrix(parentMatrix, translateMatrix(transform.x, transform.y)),
      rotateMatrix(transform.rotation),
    ),
    translateMatrix(-transform.offsetX, -transform.offsetY),
  );
}

export function projectBoxCorners(matrix: BoxMatrix, box: Box): readonly Point[] {
  return [
    applyMatrix(matrix, { x: 0, y: 0 }),
    applyMatrix(matrix, { x: box.w, y: 0 }),
    applyMatrix(matrix, { x: box.w, y: box.h }),
    applyMatrix(matrix, { x: 0, y: box.h }),
  ];
}

export function polygonBounds(points: readonly Point[]): Box {
  const first = points[0];
  if (!first) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
