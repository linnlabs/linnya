import { transcodeImageToJpeg } from '@plugin/backend/imageTranscoding';
import { SLIDES_RASTER_MAX_OUTPUT_PIXELS } from '@plugin/slides/shared/slideRasterization';
import type { RenderSlideSize } from '@plugin/slides/shared';
import { SlidesScreenshotError } from '../definitions/presentationScreenshot';

const GAP = 12;
const CAPTION = 22;

export function planContactSheet(slides: readonly number[], size: RenderSlideSize, widthPx: number, columns: number, grid: boolean) {
  if (!Number.isSafeInteger(columns) || columns < 1 || columns > 12) {
    throw new SlidesScreenshotError('slides.screenshot.invalid_request', 'Contact sheet columns must be between 1 and 12');
  }
  const count = Math.min(columns, slides.length);
  const pixelsPerInch = Math.min(widthPx / size.width, 480 / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * pixelsPerInch));
  const height = Math.max(1, Math.round(size.height * pixelsPerInch));
  const sheetWidth = GAP + count * (width + GAP);
  const sheetHeight = GAP + Math.ceil(slides.length / count) * (CAPTION + height + GAP);
  // JPEG 及 SVG 栅格器也有单边限制；极窄的长图不能只用总像素判定。
  if (sheetWidth > 32767 || sheetHeight > 32767 || sheetWidth * sheetHeight > SLIDES_RASTER_MAX_OUTPUT_PIXELS) {
    throw new SlidesScreenshotError('slides.screenshot.pixel_budget_exceeded', 'Contact sheet is too large. Select fewer slides or reduce --width.');
  }
  return { width, height, sheetWidth, sheetHeight, columns: count, grid, size,
    fileName: `sheet-${slides[0]}-${slides[slides.length - 1]}-${count}col${grid ? '-inch-grid' : ''}.jpg` };
}

type Plan = ReturnType<typeof planContactSheet>;

// 标签只从本次数值与已验证的页码生成，图片只接受当前批次内部编码的字节。
function gridAxis(inches: number, pixels: number, horizontal: boolean, plan: Plan): string {
  const lines: string[] = [];
  // 超大页面只标整数英寸倍数，使相邻标尺仍可读。
  const step = Math.max(1, Math.ceil(24 * inches / pixels));
  for (let inch = step; inch < inches; inch += step) {
    const pos = Math.round(inch * pixels / inches);
    const line = horizontal ? `M${pos} 0v${plan.height}` : `M0 ${pos}h${plan.width}`;
    const x = horizontal ? pos + 2 : 2;
    const y = horizontal ? 12 : pos - 2;
    lines.push(`<path d="${line}" stroke="white" stroke-opacity=".8" stroke-width="2"/><path d="${line}" stroke="#334155" stroke-dasharray="3 3"/><text x="${x}" y="${y}" font-size="10" fill="#0f172a" stroke="white" stroke-width="2" paint-order="stroke">${inch}</text>`);
  }
  return lines.join('');
}

export async function encodeContactSheet(plan: Plan, pages: readonly { slideNumber: number; jpeg: Uint8Array }[]): Promise<Uint8Array> {
  const grid = plan.grid ? gridAxis(plan.size.width, plan.width, true, plan) + gridAxis(plan.size.height, plan.height, false, plan) : '';
  const tiles = pages.map(({ slideNumber, jpeg }, index) => {
    const x = GAP + (index % plan.columns) * (plan.width + GAP);
    const y = GAP + Math.floor(index / plan.columns) * (plan.height + CAPTION + GAP);
    const uri = Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength).toString('base64');
    return `<g transform="translate(${x} ${y})"><text y="15" font-size="14" fill="#222">${slideNumber}${plan.grid ? ' · in' : ''}</text><g transform="translate(0 ${CAPTION})"><image width="${plan.width}" height="${plan.height}" preserveAspectRatio="none" xlink:href="data:image/jpeg;base64,${uri}"/>${grid}</g></g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${plan.sheetWidth}" height="${plan.sheetHeight}"><rect width="100%" height="100%" fill="#eef0f2"/>${tiles.join('')}</svg>`;
  return transcodeImageToJpeg(Buffer.from(svg), { quality: 90, chromaSubsampling: '4:4:4', maxInputPixels: SLIDES_RASTER_MAX_OUTPUT_PIXELS });
}
