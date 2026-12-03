export type JpegChromaSubsampling = '4:4:4' | '4:2:0';

export interface JpegTranscodingOptions {
  readonly quality: number;
  readonly chromaSubsampling: JpegChromaSubsampling;
  readonly maxInputPixels: number;
  /** 可选输出宽度上限，按原比例缩小。输入预算仍按原始像素核验。 */
  readonly maxWidthPx?: number;
}

export type ImageTranscodingErrorCode =
  | 'invalid_options'
  | 'invalid_image';

export class ImageTranscodingError extends Error {
  readonly name = 'ImageTranscodingError';

  constructor(
    readonly code: ImageTranscodingErrorCode,
    message: string,
  ) {
    super(message);
  }
}
