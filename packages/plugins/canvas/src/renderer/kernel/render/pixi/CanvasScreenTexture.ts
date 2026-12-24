import { CanvasSource, Sprite, Texture } from 'pixi.js';
import { destroyCanvasTexture } from './destroyCanvasTexture';

function createDrawing(): {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas'),
    context = canvas.getContext('2d');
  if (!context) throw new Error('canvas_2d_unavailable');
  return { canvas, context };
}

/**
 * 屏幕坐标的 2D 文字层：同一块离屏 canvas 改尺寸后，Pixi 8.22 复用的纹理会和内容错位或整层消失，
 * 所以像素尺寸一变就换新纹理；同尺寸重画只上传内容。
 */
export class CanvasScreenTexture {
  readonly sprite = new Sprite();
  private drawing = createDrawing();
  private texture: Texture<CanvasSource> | null = null;

  get context(): CanvasRenderingContext2D {
    return this.drawing.context;
  }
  /** 显卡进程重启后旧画布的内容和上下文都不能再用：换一张新的，等下次绘制。 */
  renew(): void {
    this.drawing = createDrawing();
    this.replaceTexture();
  }

  /** 按物理像素准备画布；返回的上下文已清空，变换为单位矩阵。 */
  prepare(pixelWidth: number, pixelHeight: number): CanvasRenderingContext2D {
    const width = Math.max(1, Math.ceil(pixelWidth)),
      height = Math.max(1, Math.ceil(pixelHeight));
    const { canvas, context } = this.drawing;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.replaceTexture();
    } else {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, width, height);
    }
    return context;
  }

  /** 上传本次绘制，并把精灵铺到给定的显示尺寸。 */
  commit(displayWidth: number, displayHeight: number): void {
    if (!this.texture) this.replaceTexture();
    this.texture?.source.update();
    this.sprite.width = displayWidth;
    this.sprite.height = displayHeight;
  }

  private replaceTexture(): void {
    const previous = this.texture;
    this.texture = new Texture({ source: new CanvasSource({ resource: this.drawing.canvas }) });
    this.sprite.texture = this.texture;
    previous?.destroy(true);
  }

  destroy(): void {
    this.sprite.destroy();
    if (this.texture) destroyCanvasTexture(this.texture);
    this.texture = null;
  }
}
