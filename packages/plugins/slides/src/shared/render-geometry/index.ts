export type {
  ChartFrame,
  ChartFrameOptions,
  ChartPoint,
  ChartValueRange,
  RadarPoint,
  SnappedRect,
} from './chartGeometry';
export {
  buildCartesianRange,
  buildChartFrame,
  buildClusterBarThickness,
  buildRadarPoints,
  CHART_GAP_WIDTH_RATIO,
  CHART_LABEL_FONT_FAMILY,
  CHART_LABEL_FONT_SIZE,
  isRadialChart,
  pointsToFlatArray,
  resolveChartPalette,
  resolveSeriesType,
  snapRect,
  snapStrokeCenter,
  valueToX,
  valueToY,
} from './chartGeometry';

export type {
  RenderTextMeasureBox,
  RenderTextMeasureInput,
  RenderTextMeasureLine,
  RenderTextMeasurePadding,
  RenderTextMeasureParagraph,
  RenderTextMeasurePort,
  RenderTextMeasureResult,
  RenderTextMeasureSourceKind,
  RenderTextMeasureStyle,
} from './textGeometry';

export type {
  ImageCropInsets,
  ImageFitGeometry,
  ImageFitGeometryInput,
  ImageFitMode,
  ImageFocusPoint,
  NormalizedImageRect,
} from './imageGeometry';
export {
  hasImageCrop,
  IMAGE_CROP_MIN_VISIBLE,
  resolveImageCropRegion,
  resolveImageFitGeometry,
} from './imageGeometry';
export { resolveBoxRotation } from './boxRotation';
export {
  applyMatrix, identityMatrix, invertMatrix, multiplyMatrix, polygonBounds, rotateMatrix, translateMatrix,
  projectBoxCorners, resolveBoxMatrix, type BoxMatrix,
} from './boxTransform';
