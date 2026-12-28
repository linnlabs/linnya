export type {
  RenderNodeSelectionGeometry,
  RenderNodeSelectionPoint,
  RenderNodeSelectionRect,
} from './definitions/renderNodeSelectionTypes';
export {
  collectRenderNodeSelectionGeometries,
  findRenderNodeSelectionGeometryAtPoint,
  type RenderNodeSelectionPredicate,
} from './functions/renderNodeSelectionGeometry';
export {
  normalizeRect,
  pointInRect,
  rectFromPoints,
  rectToPolygon,
  rectsIntersect,
} from './functions/selectionGeometry';
export {
  applyMatrix, identityMatrix, invertMatrix, multiplyMatrix, polygonBounds, rotateMatrix, translateMatrix,
  type BoxMatrix as RenderNodeSelectionMatrix,
} from '@plugin/slides/shared/render-geometry';
