import {
  resolveSlideRasterPixelSize,
  SLIDE_RASTER_PIXELS_FORMAT,
  type SlideRasterRequest,
  type SlideRasterSuccess,
} from '@plugin/slides/shared/slideRasterization';
import {
  RenderImageResourceError,
} from '../../renderImageResources';
import { RenderChartResourceError } from '../../renderChartResources';
import { loadSlideVisualResources } from '../../renderVisualResources';
import { SlideRasterizationError } from '../definitions/slideRasterizationError';
import { rasterizeShapeBackdrop } from '../../konvaPreview';
import { createKonvaRasterCanvas } from '../functions/createKonvaRasterCanvas';

export async function renderSlideRasterToCanvas(
  request: SlideRasterRequest,
  signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  const pixelSize = resolveSlideRasterPixelSize(request.profile);

  try {
    signal?.throwIfAborted();
    const card = request.backdropOnlyId ? request.slide.elements.find(node => node.id === request.backdropOnlyId) : undefined;
    const slide = card ? { ...request.slide, elements: request.slide.elements.filter(node => node.zIndex < card.zIndex) } : request.slide;
    const resources = await loadSlideVisualResources(slide, {
      failureMode: 'reject',
      chartPixelRatio: request.profile.pixelRatio,
      ...(signal ? { signal } : {}),
    });
    signal?.throwIfAborted();

    const canvas = createKonvaRasterCanvas({
      slide,
      slideSize: request.slideSize,
      pixelSize,
      images: resources.imageResources,
      chartResources: resources.chartResources,
      transparentBackground: request.profile.transparentBackground,
    });
    if (card?.kind === 'shape' && card.backdrop) {
      const scale = canvas.width / request.slideSize.width;
      return rasterizeShapeBackdrop(canvas, card, card.box.x * scale, card.box.y * canvas.height / request.slideSize.height, scale);
    }
    return canvas;
  } catch (error) {
    if (error instanceof SlideRasterizationError) {
      throw error;
    }
    if (error instanceof RenderImageResourceError || error instanceof RenderChartResourceError) {
      throw new SlideRasterizationError(
        'slides.raster.resource_load_failed',
        error.message,
      );
    }
    throw new SlideRasterizationError(
      'slides.raster.render_failed',
      error instanceof Error ? error.message : 'Slide raster rendering failed',
    );
  }
}

export async function renderSlideRasterToImageBitmap(
  request: SlideRasterRequest,
  signal?: AbortSignal,
): Promise<ImageBitmap> {
  const canvas = await renderSlideRasterToCanvas(request, signal);
  try {
    signal?.throwIfAborted();
    return await createImageBitmap(canvas);
  } catch (error) {
    throw new SlideRasterizationError(
      'slides.raster.render_failed',
      error instanceof Error ? error.message : 'ImageBitmap creation failed',
    );
  }
}

/** worker 的唯一出口：按 profile.format 交出 PNG 文件或原始像素。 */
export async function renderSlideRasterResult(
  request: SlideRasterRequest,
  signal?: AbortSignal,
): Promise<SlideRasterSuccess> {
  const canvas = await renderSlideRasterToCanvas(request, signal);
  signal?.throwIfAborted();
  const bytes = request.profile.format === SLIDE_RASTER_PIXELS_FORMAT
    ? readCanvasPixels(canvas)
    : encodeCanvasAsPng(canvas);
  return {
    status: 'success',
    requestId: request.requestId,
    format: request.profile.format,
    widthPx: canvas.width,
    heightPx: canvas.height,
    bytes,
  };
}

/** getImageData 给的是非预乘 RGBA，与合同一致；复制成普通 Uint8Array 才能经 IPC 结构化克隆。 */
function readCanvasPixels(canvas: HTMLCanvasElement): Uint8Array {
  const context = canvas.getContext('2d');
  if (!context) {
    throw new SlideRasterizationError('slides.raster.encode_failed', 'Canvas 2D context is unavailable');
  }
  return new Uint8Array(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/**
 * 用同步的 toDataURL 编码，不能改回 toBlob 或 OffscreenCanvas.convertToBlob。
 * Chromium 把异步 PNG 编码排进页面空闲任务：1 秒内没等到空闲才改为立即编码，开始后 5.7 秒没编完再强制完成。
 * hidden worker 窗口多数时候等不到空闲，每页白等约 1 秒、偶发约 6.7 秒，启动自检也一样。
 * toDataURL 在当前任务里直接编码，1280×720 只要几毫秒，像素与 toBlob 相同；多一次 base64 往返，对几百 KB 的 PNG 可以忽略。
 */
function encodeCanvasAsPng(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL('image/png');
  // 画布宽或高为 0 时浏览器返回 "data:,"，与 toBlob 回调 null 是同一种失败
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new SlideRasterizationError(
      'slides.raster.encode_failed',
      'Canvas PNG encoding returned no data',
    );
  }
  const binary = atob(dataUrl.slice(PNG_DATA_URL_PREFIX.length));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
