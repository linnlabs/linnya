// Pixi 的静态 uniform polyfill 支持严格 CSP；不放开 script-src unsafe-eval。
import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import type { CanvasKernel } from '../../definitions/canvasKernel';
import type { CanvasKernelOptions } from '../../definitions/canvasKernelOptions';
import { readCanvasWindowWidth } from './CanvasBackingSize';
import { warmCanvasGraphicsPipeline } from './warmCanvasGraphicsPipeline';
import { PixiCanvasKernel } from './PixiCanvasKernel';

/** Pixi 应用的初始化入口；外部只看到 CanvasKernel 与业务快照。 */
export async function createPixiCanvasKernel(options: CanvasKernelOptions): Promise<CanvasKernel> {
  const app = new Application();
  const canvas = document.createElement('canvas');
  const width = options.width ?? options.host.clientWidth;
  const height = options.height ?? options.host.clientHeight;
  // 画布页面的绘图缓冲一开始就按窗口宽度分配，收放侧栏不再重新分配（见 CanvasBackingSize）。
  const bufferWidth = Math.max(
    1,
    options.reserveWindowWidth ? Math.max(width, readCanvasWindowWidth()) : width
  );
  await app.init({
    canvas,
    width: bufferWidth,
    height: Math.max(1, height),
    resolution: options.resolution ?? devicePixelRatio,
    autoDensity: true,
    autoStart: false,
    preference: 'webgl',
    antialias: true,
    backgroundAlpha: 0,
  });
  try {
    warmCanvasGraphicsPipeline(app.renderer);
    return new PixiCanvasKernel(app, options, { width, height, bufferWidth });
  } catch (error) {
    // app 已持有 WebGL 上下文；kernel 尚未接管所有权前抛错，只能在这里释放。
    app.destroy(true, { children: true, texture: true, textureSource: true });
    throw error;
  }
}
