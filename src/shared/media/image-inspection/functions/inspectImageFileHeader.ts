import { open } from 'node:fs/promises';
import { detectSupportedImageMediaType } from './inspectImageBytes';

/** WebP 三种编码的画布尺寸都在前 30 字节里；PNG 与 JPEG 只用这些字节认格式。 */
const HEADER_BYTES = 30;

export interface ImageFileHeader {
  /** 浏览器遵从图片方向后呈现的尺寸。 */
  readonly displayWidth: number;
  readonly displayHeight: number;
}

function readWebpSize(header: Buffer): ImageFileHeader | null {
  const chunk = header.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { displayWidth: header.readUIntLE(24, 3) + 1, displayHeight: header.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L' && header[20] === 0x2f) {
    const bits = header.readUInt32LE(21);
    return { displayWidth: (bits & 0x3fff) + 1, displayHeight: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ' && header.readUIntBE(23, 3) === 0x9d012a) {
    return {
      displayWidth: header.readUInt16LE(26) & 0x3fff,
      displayHeight: header.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
}

async function readHeaderBytes(filePath: string): Promise<Buffer> {
  const handle = await open(filePath, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * 不读整张图就回答“是不是能显示的图片、多大”，供排版预留位置。主体是否完整只有 `inspectImageBytes` 知道。
 *
 * WebP 自己读尺寸，不交给 sharp：libvips 按路径缓存 WebP 的加载结果，同名文件被覆盖后仍返回旧尺寸；
 * 它也不接受截断的 WebP，绕开缓存就得把整个文件读进来。
 */
export async function inspectImageFileHeader(input: {
  readonly filePath: string;
  readonly maxImagePixels: number;
}): Promise<ImageFileHeader | null> {
  const header = await readHeaderBytes(input.filePath);
  const mediaType = detectSupportedImageMediaType(header);
  if (!mediaType) return null;

  let size: ImageFileHeader | null;
  if (mediaType === 'image/webp') {
    size = header.length === HEADER_BYTES ? readWebpSize(header) : null;
  } else {
    const { default: sharp } = await import('sharp');
    try {
      const { autoOrient } = await sharp(input.filePath, { failOn: 'error' }).metadata();
      size = { displayWidth: autoOrient.width, displayHeight: autoOrient.height };
    } catch {
      // sharp 对损坏的文件头只给一句文字，没有可区分的错误码；读不出尺寸就是不能显示。
      return null;
    }
  }
  if (!size || size.displayWidth === 0 || size.displayHeight === 0) return null;
  return size.displayWidth * size.displayHeight <= input.maxImagePixels ? size : null;
}
