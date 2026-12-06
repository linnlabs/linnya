import {
  canvasDefaultImageSize,
  type CanvasCommand,
  type CanvasPoint,
} from '@plugin/canvas/shared';
import type { CanvasPreparedImage } from '../definitions/cardCreation';
/** 每张图依次向右下错开的距离：一次导入多张时能看出是几张。 */
const CANVAS_IMAGE_CASCADE = 24;

/** 一次导入的整组图片占的范围，用来在视口里找一块放得下整组的空地。 */
export function canvasImageCardsSize(images: readonly CanvasPreparedImage[]): {
  readonly width: number;
  readonly height: number;
} {
  return images.reduce(
    (size, image, index) => {
      const card = canvasDefaultImageSize(image);
      return {
        width: Math.max(size.width, index * CANVAS_IMAGE_CASCADE + card.width),
        height: Math.max(size.height, index * CANVAS_IMAGE_CASCADE + card.height),
      };
    },
    { width: 0, height: 0 }
  );
}

export function buildCanvasImageCards(
  images: readonly CanvasPreparedImage[],
  point: CanvasPoint
): readonly CanvasCommand[] {
  return images.map((image, index) => ({
    op: 'addImage',
    ref: `$image${index}`,
    ...canvasDefaultImageSize(image),
    x: point.x + index * CANVAS_IMAGE_CASCADE,
    y: point.y + index * CANVAS_IMAGE_CASCADE,
    data: { assetId: image.assetId, caption: '', alt: '', crop: null },
  }));
}
