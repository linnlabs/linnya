import sharp from 'sharp';
import { ImageInspectionError, inspectImageBytes } from '../../../../shared/media/image-inspection';
import {
  ICON_LIBRARY_BITMAP_MAX_EDGE,
  type IconImageProcessingRequest,
  type IconImageProcessingResult,
  type IconImageProcessorPort,
} from '../../definitions/iconLibrary';
import {
  SVG_TINT_RENDER_SIZE,
  analyzeSvgPixels,
} from '../../functions/iconLibraryRules';

async function processSvg(bytes: Uint8Array): Promise<IconImageProcessingResult> {
  try {
    // 渲染一次 64×64：既验证 SVG 能真的画出来，也用同一份像素判断是否只有一种颜色。
    const { data, info } = await sharp(Buffer.from(bytes), { failOn: 'error' })
      .resize({
        width: SVG_TINT_RENDER_SIZE,
        height: SVG_TINT_RENDER_SIZE,
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const analysis = analyzeSvgPixels({ data, premultiplied: info.premultiplied });
    if (!analysis.visible) return { status: 'failed', code: 'unreadable' };
    return { status: 'ok', mediaType: 'image/svg+xml', tintable: analysis.tintable };
  } catch {
    return { status: 'failed', code: 'unreadable' };
  }
}

async function processBitmap(request: IconImageProcessingRequest): Promise<IconImageProcessingResult> {
  try {
    const buffer = Buffer.from(request.bytes);
    const inspected = await inspectImageBytes({
      bytes: buffer,
      maxImagePixels: request.maxBitmapPixels,
    });
    const side = Math.min(inspected.displayWidth, inspected.displayHeight, ICON_LIBRARY_BITMAP_MAX_EDGE);
    const content = await sharp(buffer, {
      failOn: 'error',
      limitInputPixels: request.maxBitmapPixels,
    })
      .rotate()
      .resize({ width: side, height: side, fit: 'cover', position: 'centre' })
      .ensureAlpha()
      .png()
      .toBuffer();
    return {
      status: 'ok',
      mediaType: 'image/png',
      content: new Uint8Array(content),
      tintable: false,
    };
  } catch (error) {
    if (error instanceof ImageInspectionError && error.code === 'image_pixel_limit_exceeded') {
      return { status: 'failed', code: 'too_many_pixels', limitPixels: request.maxBitmapPixels };
    }
    return { status: 'failed', code: 'unreadable' };
  }
}

export function createSharpIconImageProcessor(): IconImageProcessorPort {
  return {
    process(request) {
      return request.format === 'svg' ? processSvg(request.bytes) : processBitmap(request);
    },
  };
}
