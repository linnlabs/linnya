// Pixi 的静态 uniform polyfill 支持严格 CSP；不放开 script-src unsafe-eval。
import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import type { CanvasKernel } from '../../definitions/canvasKernel';
import type { CanvasKernelOptions } from '../../definitions/canvasKernelOptions';
import { readCanvasWindowWidth } from './CanvasBackingSize';
import { warmCanvasGraphicsPipeline } from './warmCanvasGraphicsPipeline';
import { takeParkedCanvasApplication } from './parkedCanvasApplication';
import { readCanvasGpuMode } from './readCanvasGpuMode';
import { PixiCanvasKernel } from './PixiCanvasKernel';

/** Pixi 应用的初始化入口；外部只看到 CanvasKernel 与业务快照。 */
export async function createPixiCanvasKernel(options: CanvasKernelOptions): Promise<CanvasKernel> {
  const width = options.width ?? options.host.clientWidth;
  const height = options.height ?? options.host.clientHeight;
  // 画布页面的绘图缓冲一开始就按窗口宽度分配，收放侧栏不再重新分配（见 CanvasBackingSize）。
  const bufferWidth = Math.max(
    1,
    options.reserveWindowWidth ? Math.max(width, readCanvasWindowWidth()) : width
  );
  const resolution = options.resolution ?? devicePixelRatio;
  // 上一张画布关闭时停放的应用已有上下文和编译好的着色器，接上它就不再同步等 GPU（见 parkedCanvasApplication）。
  const parked = takeParkedCanvasApplication();
  const app = parked ?? (await initCanvasApplication(bufferWidth, height, resolution));
  try {
    // 先问 GPU 再改尺寸：停放的应用此刻缓冲还是 1×1、GPU 进程空闲，同步询问立即返回；
    // 改尺寸后再问，就要等 GPU 进程把缓冲重新分配完（复杂画布实测约 30 ms 的冻结）。
    const gpu = readCanvasGpuMode(app.renderer);
    if (parked) parked.renderer.resize(bufferWidth, Math.max(1, height), resolution);
    else warmCanvasGraphicsPipeline(app.renderer);
    return new PixiCanvasKernel(app, options, { width, height, bufferWidth }, gpu);
  } catch (error) {
    // app 已持有 WebGL 上下文；kernel 尚未接管所有权前抛错，只能在这里释放。
    app.destroy(true, { children: true, texture: true, textureSource: true });
    throw error;
  }
}

async function initCanvasApplication(
  width: number,
  height: number,
  resolution: number
): Promise<Application> {
  const app = new Application();
  await app.init({
    canvas: document.createElement('canvas'),
    width,
    height: Math.max(1, height),
    resolution,
    autoDensity: true,
    autoStart: false,
    preference: 'webgl',
    antialias: true,
    backgroundAlpha: 0,
  });
  return app;
}
