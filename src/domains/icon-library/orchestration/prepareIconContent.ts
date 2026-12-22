import type { IconLibraryMediaType } from '@app/schemas/icon-library';
import {
  ICON_LIBRARY_SVG_MAX_BYTES,
  type IconImageProcessorPort,
  type IconLibraryFailure,
} from '../definitions/iconLibrary';
import { detectIconSourceFormat } from '../functions/iconLibraryRules';

export interface PreparedIconContent {
  readonly status: 'ok';
  readonly mediaType: IconLibraryMediaType;
  readonly tintable: boolean;
  /** SVG 原样字节，或位图裁正后的 PNG 字节。 */
  readonly content: Uint8Array;
}

export interface FailedIconContent {
  readonly status: 'failed';
  readonly failure: IconLibraryFailure;
}

export type IconContentPreparationResult = PreparedIconContent | FailedIconContent;

/** 导入与预览共用的识别、大小检查和图片处理；上限由组合处传入。 */
export async function prepareIconContent(input: {
  readonly bytes: Uint8Array;
  readonly maxBitmapBytes: number;
  readonly maxBitmapPixels: number;
  readonly imageProcessor: IconImageProcessorPort;
}): Promise<IconContentPreparationResult> {
  const bytes = new Uint8Array(input.bytes);
  const format = detectIconSourceFormat(bytes);
  if (format === null) {
    return { status: 'failed', failure: { status: 'failed', code: 'unsupported_format' } };
  }
  if (format === 'svg' && bytes.byteLength > ICON_LIBRARY_SVG_MAX_BYTES) {
    return {
      status: 'failed',
      failure: { status: 'failed', code: 'too_large', limitBytes: ICON_LIBRARY_SVG_MAX_BYTES },
    };
  }
  if (format !== 'svg' && bytes.byteLength > input.maxBitmapBytes) {
    return {
      status: 'failed',
      failure: { status: 'failed', code: 'too_large', limitBytes: input.maxBitmapBytes },
    };
  }

  const processed = await input.imageProcessor.process({
    bytes,
    format,
    maxBitmapPixels: input.maxBitmapPixels,
  });
  if (processed.status === 'failed') return { status: 'failed', failure: processed };

  // SVG 原样保存，不改写、不清洗：界面永远用 <img> 或 CSS 蒙版显示，浏览器以图片方式打开时
  // 不执行脚本、不加载外部资源；任何调用方都不得把它插进页面 DOM，否则存储的脚本会在宿主页面执行。
  return {
    status: 'ok',
    mediaType: processed.mediaType,
    tintable: processed.tintable,
    content: processed.mediaType === 'image/svg+xml' ? bytes : processed.content,
  };
}
