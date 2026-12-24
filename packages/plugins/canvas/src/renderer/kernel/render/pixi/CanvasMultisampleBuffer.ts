import { createTimer } from '@linnya/renderer-ui';
import { type Renderer, type RenderOptions, WebGLRenderer } from 'pixi.js';

/** Chromium 给 antialias 画布的默认采样数，与它相同，边缘才能和原来逐像素一致。 */
const SAMPLES = 4;
/** 最后一帧之后等这么久再归还。重建让下一帧多等几毫秒，连续操作中间的短停顿不必付这个代价。 */
const RELEASE_DELAY_MS = 5_000;

interface MultisampleStorage {
  readonly framebuffer: WebGLFramebuffer;
  readonly color: WebGLRenderbuffer;
  readonly stencil: WebGLRenderbuffer;
  readonly width: number;
  readonly height: number;
}

/**
 * 画布自己管理的抗锯齿缓冲：画之前备好，画完解析到屏幕，停笔后归还。
 *
 * 用浏览器自带的抗锯齿时，4 倍颜色缓冲和 4 倍深度模板缓冲从打开到关闭一直占着：2880×1764 物理像素下
 * 分别是 77 MiB 和 97 MiB。它们只在画一帧时有用，画布又只在内容变化时才画，停着不动时全是闲置。
 * 浏览器那一份无法单独归还，也无法只要模板，所以上下文关掉自带抗锯齿，换成这一份。
 *
 * 画布没有深度测试，附件只建模板（卡片圆角和连线遮罩用）；Mac 上每个采样从 5 字节降到 1 字节。
 *
 * 方法名是 Pixi 绘制流程的钩子，与 Pixi 自己的各个子系统用同一组：调用方照常 app.render()，不经手缓冲。
 * 每帧只绑定、解析、推后归还，建缓冲只发生在尺寸变化或归还之后的第一帧。
 */
export class CanvasMultisampleBuffer {
  private storage: MultisampleStorage | null = null;
  private readonly idle = createTimer();
  /** 解析之后不再需要的内容；每帧都用，只建一次。 */
  private readonly discarded: number[];
  private readonly releaseIdle = () => {
    this.release();
    // 停笔后没有后续绘制推动命令队列，不主动提交，删除会一直排在队里，显存不会归还。
    this.renderer.gl.flush();
  };

  private constructor(private readonly renderer: WebGLRenderer) {
    this.discarded = [renderer.gl.COLOR_ATTACHMENT0, renderer.gl.STENCIL_ATTACHMENT];
  }

  /**
   * 接上之后，画主画布的每一帧都经过这份缓冲；随 renderer 一起销毁。
   * 上下文必须不带 antialias：解析的目标是屏幕，屏幕自己有多重采样时解析会失败。
   */
  static attach(renderer: Renderer): void {
    if (!(renderer instanceof WebGLRenderer)) throw new Error('canvas_webgl_required');
    const buffer = new CanvasMultisampleBuffer(renderer);
    renderer.runners.prerender.add(buffer);
    renderer.runners.postrender.add(buffer);
    renderer.runners.contextChange.add(buffer);
    renderer.runners.destroy.add(buffer);
  }

  prerender({ target }: RenderOptions): void {
    const { renderTarget, view } = this.renderer;
    // 出图和预热着色器画进纹理，各有自己的缓冲。
    if (target !== view.renderTarget) return;
    const { framebuffer, stencil } = this.prepare();
    // Pixi 开始画主画布时从这两个字段取绘制目标；上下文恢复后它会换一个新对象，所以每帧都写。
    const root = renderTarget.getGpuRenderTarget(view.renderTarget);
    root.framebuffer = framebuffer;
    root.depthStencilRenderBuffer = stencil;
    this.idle.start(this.releaseIdle, RELEASE_DELAY_MS);
  }

  postrender({ target }: RenderOptions): void {
    const { gl, renderTarget, view } = this.renderer;
    if (target !== view.renderTarget || !this.storage) return;
    const { framebuffer, width, height } = this.storage;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // 内容已经交给屏幕，告诉驱动不必把这两块写回内存。
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, this.discarded);
    // 上面绕过 Pixi 改了绑定，让它下次重新绑定，不按旧缓存跳过。
    renderTarget.resetState();
  }

  /** 上下文恢复。旧缓冲已随丢失的上下文失效，再删是对无效对象操作，只丢引用。 */
  contextChange(): void {
    this.idle.cancel();
    this.storage = null;
  }

  destroy(): void {
    this.release();
  }

  /** Pixi 仍记着这两个对象，下一帧开画前会改写；它销毁时再删一次，对已删除的对象是空操作。 */
  private release(): void {
    this.idle.cancel();
    if (!this.storage) return;
    const { gl } = this.renderer;
    gl.deleteFramebuffer(this.storage.framebuffer);
    gl.deleteRenderbuffer(this.storage.color);
    gl.deleteRenderbuffer(this.storage.stencil);
    this.storage = null;
  }

  private prepare(): MultisampleStorage {
    const { gl } = this.renderer;
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight;
    if (this.storage?.width === width && this.storage.height === height) return this.storage;
    this.release();
    const framebuffer = gl.createFramebuffer(),
      color = gl.createRenderbuffer(),
      stencil = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, stencil);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SAMPLES, gl.STENCIL_INDEX8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, stencil);
    // 这里也绕过了 Pixi 的绑定缓存。
    this.renderer.renderTarget.resetState();
    this.storage = { framebuffer, color, stencil, width, height };
    return this.storage;
  }
}
