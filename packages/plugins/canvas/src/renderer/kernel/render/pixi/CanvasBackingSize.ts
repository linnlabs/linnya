import type { Application } from 'pixi.js';

/** 尺寸连续变化时沿变化方向多分配的余量（CSS 像素）。侧栏宽度一般不超过它，一次收放只分配一次。 */
const HEADROOM = 512;

/** 绘图缓冲的宽度：初始化时实际分配的逻辑宽度，以及之后分配宽度的下限。 */
export interface CanvasBufferWidth {
  readonly allocatedWidth: number;
  /** 没要求留宽度的画布与软件绘制返回 0，始终按显示尺寸分配。 */
  readonly floorWidth: () => number;
}

/** 画布页面缓冲宽度的下限：画布区域不会比窗口宽。初始化与之后的分配用同一个下限。 */
export function readCanvasWindowWidth(): number {
  return window.innerWidth;
}

/**
 * 画布绘图缓冲的像素尺寸，与显示尺寸分开管。
 *
 * 改 canvas 的宽高要重新分配绘图缓冲，并同步等 GPU 进程。侧栏收放这类布局过渡每帧改一次尺寸，
 * 一次收放要重新分配十几到三十次，过渡的大半时间主线程都卡在这里；GPU 进程正忙着画过渡的头几帧时，
 * 单次等待能到一百毫秒以上。
 *
 * 调用方说明尺寸还在连续变化（transient）时，只有宽或只有高在变的话，缓冲够用就不动，不够就沿这个方向
 * 多分配一截：变宽的过渡只在第一帧分配一次，变窄的过渡期间一次也不分配。调用方在尺寸停下后不带
 * transient 再调一次，缓冲收回到显示尺寸（宽度不低于下限）。
 *
 * 画布页面的缓冲宽度另有下限：窗口宽度（见 CanvasBufferWidth）。画布区域再宽也宽不过窗口，按窗口宽度
 * 分配后，收放侧栏、对话栏只改显示框，缓冲一次也不重新分配。只靠余量时一次收放仍要分配两次，打开后第一次
 * 收放的那次分配要等一百多毫秒（GPU 进程头一回分配这个尺寸），用户看到侧栏第一次收起时停顿。
 * 代价是侧栏、对话栏开着时缓冲比显示区域宽；最多与画布铺满窗口时一样大，峰值不变。
 *
 * 缓冲比显示区域大时用 object-fit: cover 贴左上角显示：另一个方向是精确的，缩放比例正好还是
 * 1 / 分辨率，多出来的部分被裁掉，内容的位置和大小不变。因此余量只能加在一个方向上。
 */
interface CanvasBufferSize {
  readonly width: number;
  readonly height: number;
}

export class CanvasBackingSize {
  private allocatedWidth: number;
  private allocatedHeight: number;
  private resolution: number;
  private readonly floorWidth: () => number;

  constructor(
    private readonly app: Pick<Application, 'renderer' | 'canvas'>,
    private width: number,
    private height: number,
    buffer: CanvasBufferWidth
  ) {
    this.allocatedWidth = buffer.allocatedWidth;
    this.allocatedHeight = height;
    this.resolution = app.renderer.resolution;
    this.floorWidth = buffer.floorWidth;
    // 初始化就按下限分配时，元素的盒子要先改回显示尺寸，否则较宽的缓冲会被压进视口。
    if (this.allocatedWidth !== width) this.present();
  }

  /** 把显示尺寸改为给定值。调用方随后要当场重画：显示范围变了，缓冲也可能刚被清空。 */
  fit(width: number, height: number, resolution = this.resolution, transient = false): void {
    const widthChanged = width !== this.width,
      heightChanged = height !== this.height;
    this.width = width;
    this.height = height;
    const target = { width: Math.max(width, this.floorWidth()), height };
    const next = transient
      ? this.planTransient(target, resolution, widthChanged, heightChanged)
      : target;
    const reallocated = this.allocate(next.width, next.height, resolution);
    // 尺寸与缓冲都没变时不碰样式：首次回调的尺寸与初始化时相同，元素保持原来的 100%。
    if (reallocated || widthChanged || heightChanged) this.present();
  }

  private planTransient(
    target: CanvasBufferSize,
    resolution: number,
    widthChanged: boolean,
    heightChanged: boolean
  ): CanvasBufferSize {
    const current = { width: this.allocatedWidth, height: this.allocatedHeight };
    if (resolution !== this.resolution) return target;
    if (!widthChanged && !heightChanged) return current;
    if (widthChanged && heightChanged) return target;
    if (widthChanged) {
      if (current.height === target.height && current.width >= target.width) return current;
      return { width: target.width + HEADROOM, height: target.height };
    }
    // 高度在变时余量留在高度方向，宽度暂时回到显示宽度（两个方向都比显示大会被缩小显示）；
    // 停下后的精确调用再按宽度下限分配。
    if (current.width === this.width && current.height >= this.height) return current;
    return { width: this.width, height: this.height + HEADROOM };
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
