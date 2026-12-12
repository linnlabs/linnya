import sharp from 'sharp';
import { invokeHiddenWorker } from '../../../../../src/electron-main/hidden-worker/standaloneHiddenWorkerRuntime';
import type { PresentationRenderModel } from '../../src/shared/renderModel';
import { parseSlideRasterResult, type SlideRasterRequest } from '../../src/shared/slideRasterization';
import { readPixel } from './rasterPixels';

const SHAPE_GEOMETRY_DECK_SOURCE = `
const slide = createSlide({ background: { color: '#FFFFFF' } });

const triangle = createShape({ geometry: 'triangle', position: 'absolute', x: 0.5, y: 0.5, width: 2, height: 1.5, fill: '#DC2626' });
const pentagon = createShape({ geometry: { type: 'regularPolygon', sides: 5 }, position: 'absolute', x: 3, y: 0.5, width: 2, height: 1.5, fill: '#2563EB' });
const trapezoid = createShape({ geometry: { type: 'trapezoid', topLeftInset: 0, topRightInset: 0.3 }, position: 'absolute', x: 5.5, y: 0.5, width: 2, height: 1.5, fill: '#16A34A' });
const parallelogram = createShape({ geometry: { type: 'parallelogram', slant: 0.25, direction: 'right' }, position: 'absolute', x: 8, y: 0.5, width: 2, height: 1.5, fill: '#9333EA' });
const polygon = createShape({ geometry: { type: 'polygon', points: [{ x: 0, y: 0.2 }, { x: 0.75, y: 0 }, { x: 1, y: 0.8 }, { x: 0.3, y: 1 }] }, position: 'absolute', x: 1.75, y: 3, width: 2.5, height: 1.5, fill: '#EA580C' });
const curved = createShape({ geometry: { type: 'path', viewBox: { width: 100, height: 100 }, commands: [{ type: 'moveTo', x: 0, y: 80 }, { type: 'cubicTo', x1: 20, y1: 0, x2: 80, y2: 0, x: 100, y: 80 }, { type: 'lineTo', x: 50, y: 100 }, { type: 'close' }] }, position: 'absolute', x: 5.75, y: 3, width: 2.5, height: 1.5, fill: '#0891B2' });

slide.add(triangle, pentagon, trapezoid, parallelogram, polygon, curved);
compose({ title: 'Shape Geometry E2E', layout: '16x9', slides: [slide] });
`;

export async function assertDeckSourceShapeGeometryRenders(
  compile: (source: string, id: string) => Promise<PresentationRenderModel>,
): Promise<void> {
  const renderModel = await compile(
    SHAPE_GEOMETRY_DECK_SOURCE,
    'shape-geometry-e2e',
  );
  const rasterRequest: SlideRasterRequest = {
    requestId: 'slides-shape-geometry-deck-source-e2e',
    slide: renderModel.slides[0],
    slideSize: renderModel.slideSize,
    profile: {
      id: 'slides-shape-geometry-e2e-v1',
      viewportWidthPx: 960,
      viewportHeightPx: 540,
      pixelRatio: 1,
      format: 'png',
    },
  };
  const raster = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', rasterRequest));
  if (raster.status === 'failure') {
    throw new Error(`shape raster failed: ${raster.error.code}: ${raster.error.message}`);
  }
  await assertShapePixels(raster.bytes, raster.widthPx, raster.heightPx);
  console.log(`deck.js -> compose -> RenderModel -> PNG shape geometry passed: ${raster.widthPx}x${raster.heightPx}`);
  await assertRgbaMatchesPng(rasterRequest, raster.bytes);
}

/** inspect 读字下底色用 rgba；它必须与同一请求的 PNG 解码出的像素一致，否则检查看到的不是用户看到的。 */
async function assertRgbaMatchesPng(pngRequest: SlideRasterRequest, pngBytes: Uint8Array): Promise<void> {
  const pixels = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', {
    ...pngRequest,
    requestId: `${pngRequest.requestId}-rgba`,
    profile: { ...pngRequest.profile, format: 'rgba' },
  }));
  if (pixels.status === 'failure') {
    throw new Error(`rgba raster failed: ${pixels.error.code}: ${pixels.error.message}`);
  }
  const decoded = await sharp(pngBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (pixels.format !== 'rgba' || pixels.widthPx !== decoded.info.width || pixels.heightPx !== decoded.info.height) {
    throw new Error('rgba raster dimensions do not match the PNG of the same request');
  }
  let maxDelta = 0;
  for (let index = 0; index < pixels.bytes.length; index += 1) {
    maxDelta = Math.max(maxDelta, Math.abs(pixels.bytes[index] - decoded.data[index]));
  }
  // PNG 无损，同一张 canvas 的两种读法只可能差在预乘透明度的取整上。
  if (maxDelta > 1) {
    throw new Error(`rgba raster differs from PNG pixels by ${maxDelta}`);
  }
  console.log(`rgba pixels match PNG: ${pixels.widthPx}x${pixels.heightPx}, max channel delta ${maxDelta}`);
}

async function assertShapePixels(bytes: Uint8Array, width: number, height: number): Promise<void> {
  const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== width || decoded.info.height !== height) {
    throw new Error('shape raster decoded dimensions do not match worker result');
  }
  const scale = width / 10;
  const coloredCenters: ReadonlyArray<readonly [number, number, string]> = [
    [1.5, 1.25, 'triangle'],
    [4, 1.25, 'pentagon'],
    [6.5, 1.25, 'trapezoid'],
    [9, 1.25, 'parallelogram'],
    [3, 3.75, 'polygon'],
    [7, 3.8, 'curved path'],
  ];
  for (const [x, y, label] of coloredCenters) {
    if (isNearWhite(readPixel(decoded.data, decoded.info.channels, width, x * scale, y * scale))) {
      throw new Error(`${label} center was not rendered`);
    }
  }
  const whiteCorners: ReadonlyArray<readonly [number, number, string]> = [
    [0.55, 0.55, 'triangle'],
    [3.05, 0.55, 'pentagon'],
    [7.45, 0.55, 'right trapezoid'],
    [8.05, 0.55, 'parallelogram'],
    [4.2, 3.05, 'polygon'],
    [5.8, 3.05, 'curved path'],
  ];
  for (const [x, y, label] of whiteCorners) {
    if (!isNearWhite(readPixel(decoded.data, decoded.info.channels, width, x * scale, y * scale))) {
      throw new Error(`${label} corner is filled like a rectangle; geometry was not applied`);
    }
  }
}

function isNearWhite([red, green, blue]: readonly [number, number, number]): boolean {
  return red > 245 && green > 245 && blue > 245;
}
