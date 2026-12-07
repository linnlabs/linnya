// Pixi 的静态 uniform polyfill 支持严格 CSP；不放开 script-src unsafe-eval。
import 'pixi.js/unsafe-eval';
import { Application } from 'pixi.js';
import { canvasSurfaceRetentionSignal } from '../../canvasSurfaceRetention';
import type { CanvasKernel } from '../../definitions/canvasKernel';
import type { CanvasKernelOptions } from '../../definitions/canvasKernelOptions';
import { readCanvasWindowWidth } from './CanvasBackingSize';
import { warmCanvasGraphicsPipeline } from './warmCanvasGraphicsPipeline';
import {
  hasParkedCanvasApplication,
  parkCanvasApplication,
  takeParkedCanvasApplication,
} from './parkedCanvasApplication';
import { readCanvasGpuMode } from './readCanvasGpuMode';
import { PixiCanvasKernel } from './PixiCanvasKernel';

let openingOrActive = 0;
let preparing: Promise<void> | undefined;

/** 预热只借用停放槽；真正打开先到时直接创建，后到时接走同一个上下文。 */
export async function prepareCanvasApplication(signal: AbortSignal): Promise<void> {
  if (preparing) await preparing;
  const lifetime = AbortSignal.any([signal, canvasSurfaceRetentionSignal()]);
  if (lifetime.aborted || openingOrActive || hasParkedCanvasApplication()) return;
  preparing = warmAndPark(lifetime).finally(() => {
    preparing = undefined;
  });
  await preparing;
}

async function warmAndPark(signal: AbortSignal): Promise<void> {
  const app = await initCanvasApplication();
  try {
    if (!signal.aborted) {
      warmCanvasGraphicsPipeline(app.renderer);
      parkCanvasApplication(app, signal);
      return;
    }
  } catch (error) {
    app.destroy(true, { children: true, texture: true, textureSource: true });
    throw error;
  }
  app.destroy(true, { children: true, texture: true, textureSource: true });
}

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
  openingOrActive++;
  let app: Application | undefined;
  try {
    // 预热失败由调用它的宿主记录。实际打开仍有一次正常创建的机会。
    if (preparing) await preparing.catch(() => undefined);
    const parked = takeParkedCanvasApplication();
    app = parked ?? (await initCanvasApplication());
    // 先问 GPU 再改尺寸：停放的应用此刻缓冲还是 1×1、GPU 进程空闲，同步询问立即返回；
    // 改尺寸后再问，就要等 GPU 进程把缓冲重新分配完（复杂画布实测约 30 ms 的冻结）。
    const gpu = readCanvasGpuMode(app.renderer);
    if (!parked) warmCanvasGraphicsPipeline(app.renderer);
    app.renderer.resize(bufferWidth, Math.max(1, height), resolution);
    return new PixiCanvasKernel(
      app,
      options,
      { width, height, bufferWidth, software: gpu.software },
      returnCanvasApplication
    );
  } catch (error) {
    openingOrActive--;
    app?.destroy(true, { children: true, texture: true, textureSource: true });
    throw error;
  }
}

/** 延迟交还也算在用，避免同一帧卸载中的画布与空闲准备各建一份上下文。 */
function returnCanvasApplication(app: Application): void {
  openingOrActive--;
  parkCanvasApplication(app);
}

async function initCanvasApplication(): Promise<Application> {
  const app = new Application();
  await app.init({
    canvas: document.createElement('canvas'),
    width: 1,
    height: 1,
    resolution: 1,
    autoDensity: true,
    autoStart: false,
    preference: 'webgl',
    antialias: true,
    backgroundAlpha: 0,
  });
  return app;
}
