import type { Application } from 'pixi.js';

/** 尺寸连续变化时沿变化方向多分配的余量（CSS 像素）。侧栏宽度一般不超过它，一次收放只分配一次。 */
const HEADROOM = 512;

/**
 * 画布绘图缓冲的像素尺寸，与显示尺寸分开管。
 *
 * 改 canvas 的宽高要重新分配绘图缓冲，并同步等 GPU 进程。侧栏收放这类布局过渡每帧改一次尺寸，
 * 一次收放要重新分配十几到三十次，过渡的大半时间主线程都卡在这里；GPU 进程正忙着画过渡的头几帧时，
 * 单次等待能到一百毫秒以上。
 *
 * 调用方说明尺寸还在连续变化（transient）时，只有宽或只有高在变的话，缓冲够用就不动，不够就沿这个方向
 * 多分配一截：变宽的过渡只在第一帧分配一次，变窄的过渡期间一次也不分配。调用方在尺寸停下后按精确尺寸
 * 再调一次，缓冲收回到与显示尺寸一致。不带 transient 的调用始终按精确尺寸分配，与原先完全相同。
 *
 * 缓冲比显示区域大时用 object-fit: cover 贴左上角显示：另一个方向是精确的，缩放比例正好还是
 * 1 / 分辨率，多出来的部分被裁掉，内容的位置和大小不变。因此余量只能加在一个方向上。
 */
export class CanvasBackingSize {
  private allocatedWidth: number;
  private allocatedHeight: number;
  private resolution: number;

  constructor(
    private readonly app: Pick<Application, 'renderer' | 'canvas'>,
    private width: number,
    private height: number
  ) {
    this.allocatedWidth = width;
    this.allocatedHeight = height;
    this.resolution = app.renderer.resolution;
  }

  /** 把显示尺寸改为给定值。调用方随后要当场重画：显示范围变了，缓冲也可能刚被清空。 */
  fit(width: number, height: number, resolution = this.resolution, transient = false): void {
    const widthChanged = width !== this.width,
      heightChanged = height !== this.height;
    this.width = width;
    this.height = height;
    const next = transient
      ? this.planTransient(resolution, widthChanged, heightChanged)
      : { width, height };
    const reallocated = this.allocate(next.width, next.height, resolution);
    // 尺寸与缓冲都没变时不碰样式：首次回调的尺寸与初始化时相同，元素保持原来的 100%。
    if (reallocated || widthChanged || heightChanged) this.present();
  }

  private planTransient(
    resolution: number,
    widthChanged: boolean,
    heightChanged: boolean
  ): { readonly width: number; readonly height: number } {
    const exact = { width: this.width, height: this.height },
      current = { width: this.allocatedWidth, height: this.allocatedHeight };
    if (resolution !== this.resolution) return exact;
    if (!widthChanged && !heightChanged) return current;
    if (widthChanged && heightChanged) return exact;
    if (widthChanged) {
      if (current.height === exact.height && current.width >= exact.width) return current;
      return { width: exact.width + HEADROOM, height: exact.height };
    }
    if (current.width === exact.width && current.height >= exact.height) return current;
    return { width: exact.width, height: exact.height + HEADROOM };
  }

  /** 返回缓冲是否被重新分配（内容随之清空）。 */
  private allocate(width: number, height: number, resolution: number): boolean {
    if (
      width === this.allocatedWidth &&
      height === this.allocatedHeight &&
      resolution === this.resolution
    )
      return false;
    this.allocatedWidth = width;
    this.allocatedHeight = height;
    this.resolution = resolution;
    this.app.renderer.resize(width, height, resolution);
    return true;
  }

  /** Pixi 改尺寸时会把元素的 CSS 尺寸写成缓冲的逻辑尺寸；这里改回显示尺寸，元素的盒子始终等于画布视口。 */
  private present(): void {
    const style = this.app.canvas.style,
      oversized = this.allocatedWidth !== this.width || this.allocatedHeight !== this.height;
    style.width = `${this.width}px`;
    style.height = `${this.height}px`;
    style.objectFit = oversized ? 'cover' : '';
    style.objectPosition = oversized ? 'left top' : '';
  }
}
