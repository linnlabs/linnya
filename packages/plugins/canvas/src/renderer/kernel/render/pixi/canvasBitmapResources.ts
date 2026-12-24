import { Rectangle, Sprite, Texture, type TextureSource } from 'pixi.js';
import type { CanvasRectangle } from '../../../../shared';
import type { CanvasRasterTile } from '../../definitions/canvasKernel';

export interface CanvasBitmapOwner {
  readonly texture: Texture;
  /** 出图方交来的原图；上传并用完后关掉，此后为 null，像素只剩纹理里的一份。 */
  bitmap: ImageBitmap | null;
  /** 像素宽高。原图一关，它自己的宽高就变成 0，所以另存。 */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly frame: CanvasRectangle;
  references: number;
}
export interface CanvasBitmapRegion extends CanvasRectangle {
  readonly scale: number;
  readonly owner: CanvasBitmapOwner;
  readonly sprite: Sprite;
  readonly texture: Texture;
}
export interface CanvasBitmapLayer {
  readonly regions: readonly CanvasBitmapRegion[];
  alpha: number;
}

/** 位图只有一个owner；淡入旧层和新层的裁片共享引用，预算不重复计数，也不漏计退休资源。 */
export class CanvasBitmapResources {
  private bytes = 0;
  private sourceBytes = 0;
  constructor(private readonly upload: (source: TextureSource) => void) {}
  create(tile: CanvasRasterTile): CanvasBitmapOwner {
    const texture = Texture.from(tile.bitmap, true);
    const { width, height } = tile.bitmap;
    this.bytes += width * height * 4;
    this.sourceBytes += width * height * 4;
    return {
      texture,
      bitmap: tile.bitmap,
      pixelWidth: width,
      pixelHeight: height,
      frame: { x: tile.x, y: tile.y, width: tile.width, height: tile.height },
      references: 0,
    };
  }
  region(owner: CanvasBitmapOwner, frame: CanvasRectangle, scale: number): CanvasBitmapRegion {
    const source = owner.frame,
      x = ((frame.x - source.x) / source.width) * owner.pixelWidth,
      y = ((frame.y - source.y) / source.height) * owner.pixelHeight;
    const texture = new Texture({
      source: owner.texture.source,
      frame: new Rectangle(
        x,
        y,
        (frame.width / source.width) * owner.pixelWidth,
        (frame.height / source.height) * owner.pixelHeight
      ),
    });
    const sprite = new Sprite(texture);
    sprite.position.set(frame.x, frame.y);
    sprite.width = frame.width;
    sprite.height = frame.height;
    owner.references++;
    return { ...frame, scale, owner, texture, sprite };
  }
  release(region: CanvasBitmapRegion): void {
    region.sprite.removeFromParent();
    region.sprite.destroy();
    region.texture.destroy(false);
    const owner = region.owner;
    owner.references--;
    if (!owner.references) {
      this.bytes -= owner.pixelWidth * owner.pixelHeight * 4;
      owner.texture.destroy(true);
      this.releaseSource(owner);
    }
  }
  /**
   * 原图用完就关：ImageBitmap 的像素也在显卡进程里，留着等于每张卡存两份。Pixi 自己画的文字也是这样，
   * 上传后马上归还来源。关掉后没有来源可以重传，所以不让 Pixi 因久未使用而卸载它；
   * 上下文丢失时由缓存整批作废，重新出图。
   */
  closeSource(owner: CanvasBitmapOwner): void {
    if (!owner.bitmap) return;
    const source = owner.texture.source;
    source.autoGarbageCollect = false;
    this.upload(source);
    this.releaseSource(owner);
  }
  private releaseSource(owner: CanvasBitmapOwner): void {
    if (!owner.bitmap) return;
    this.sourceBytes -= owner.pixelWidth * owner.pixelHeight * 4;
    owner.bitmap.close();
    owner.bitmap = null;
  }
  readBytes(): number {
    return this.bytes;
  }
  /** 其中原图还开着、像素存了两份的部分；淡出中的旧图也算。 */
  readSourceBytes(): number {
    return this.sourceBytes;
  }
}

export function setCanvasBitmapLayerAlpha(layer: CanvasBitmapLayer, alpha: number): void {
  layer.alpha = alpha;
  for (const region of layer.regions) region.sprite.alpha = alpha;
}
