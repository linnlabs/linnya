import type { DocumentDisplayImageTier } from '@app/schemas';
import type { RenderAssetRef } from '../../../types/render';

/** Konva 主舞台与离屏栅格共同消费的已解码图片。 */
export interface LoadedRenderImage {
  image: HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
}

/** 舞台英寸转换为屏幕物理像素后的显示比例。 */
export interface SlideImageDisplay {
  readonly pixelsPerInch: number;
  readonly slideWidth: number;
  readonly slideHeight: number;
}

export interface SlideImageResourceTarget {
  tier?: DocumentDisplayImageTier;
  /** EXIF 转正后横竖轴互换，原先按编码长宽计算的档位可能不够。 */
  rotatedUpgrade?: DocumentDisplayImageTier;
  key: string;
  source: RenderAssetRef | string;
}

export type SlideImageResourceMap = ReadonlyMap<string, LoadedRenderImage>;

export type ImageResourceFailureMode = 'omit' | 'reject';

export class RenderImageResourceError extends Error {
  public readonly targetKey: string;

  constructor(targetKey: string) {
    super(`Image resource could not be loaded: ${targetKey}`);
    this.name = 'RenderImageResourceError';
    this.targetKey = targetKey;
  }
}
