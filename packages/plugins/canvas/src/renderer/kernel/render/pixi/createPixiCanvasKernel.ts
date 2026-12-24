import { sleep } from '@linnya/foundation';
import { nextFrame } from '@linnya/renderer-ui';
import { Application } from 'pixi.js';
import { canvasSurfaceRetentionSignal } from '../../canvasSurfaceRetention';
import type { CanvasKernel } from '../../definitions/canvasKernel';
import type { CanvasKernelOptions } from '../../definitions/canvasKernelOptions';
import { readCanvasWindowWidth } from './CanvasBackingSize';
import { CanvasMultisampleBuffer } from './CanvasMultisampleBuffer';
import { drivePixiSchedulerByFrames } from './canvasPixiEnvironment';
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
  // 销毁会延迟交还应用。切换项目后，即使新项目也有画布，旧视图也不能占用新项目的停放槽。
  const lifetime = canvasSurfaceRetentionSignal();
  // 上一张画布关闭时停放的应用已有上下文和编译好的着色器，接上它就不再同步等 GPU（见 parkedCanvasApplication）。
  openingOrActive++;
  let app: Application | undefined;
  try {
    // 预热失败由调用它的宿主记录。实际打开仍有一次正常创建的机会。
    if (preparing) {
      await preparing.catch(() => undefined);
      // 首击赶上预热时，直接接管会把链接着色器和场景装配串成一个长任务。
      // 只让出任务仍可能落在同一帧，等到帧回调再把装配排到绘制之后。切回画布无需等待。
      await nextFrame();
      await sleep(0);
    }
    const parked = takeParkedCanvasApplication();
    app = parked ?? (await initCanvasApplication());
    // 接管前可能让出过主线程，按此时的视口分配缓冲。
    const width = options.width ?? options.host.clientWidth;
    const height = options.height ?? options.host.clientHeight;
    // 画布页面的绘图缓冲一开始就按窗口宽度分配，收放侧栏不再重新分配（见 CanvasBackingSize）。
    const bufferWidth = Math.max(
      1,
      options.reserveWindowWidth ? Math.max(width, readCanvasWindowWidth()) : width
    );
    const resolution = options.resolution ?? devicePixelRatio;
    // 先问 GPU 再改尺寸：停放的应用此刻缓冲还是 1×1、GPU 进程空闲，同步询问立即返回；
    // 改尺寸后再问，就要等 GPU 进程把缓冲重新分配完（复杂画布实测约 30 ms 的冻结）。
    const gpu = readCanvasGpuMode(app.renderer);
    if (!parked) warmCanvasGraphicsPipeline(app.renderer);
    app.renderer.resize(bufferWidth, Math.max(1, height), resolution);
    return new PixiCanvasKernel(
      app,
      options,
      { width, height, bufferWidth, software: gpu.software },
      returned => {
        // 延迟交还也算在用，避免同一帧卸载中的画布与空闲准备各建一份上下文。
        openingOrActive--;
        parkCanvasApplication(returned, lifetime);
      }
    );
  } catch (error) {
    openingOrActive--;
    app?.destroy(true, { children: true, texture: true, textureSource: true });
    throw error;
  }
}

async function initCanvasApplication(): Promise<Application> {
  const canvas = document.createElement('canvas');
  // 先缩小再建上下文，免得按元素默认的 300×150 白分配一次。
  canvas.width = 1;
  canvas.height = 1;
  // 抗锯齿、深度和模板都不向浏览器要：它给的缓冲打开期间一直占着显存，由 CanvasMultisampleBuffer 按需提供。
  // Pixi 看到上下文没有模板会提示一次遮罩可能不对，模板在那份缓冲里，不受影响。
  const context = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!context) throw new Error('canvas_webgl_required');
  const app = new Application();
  await app.init({
    canvas,
    context,
    width: 1,
    height: 1,
    resolution: 1,
    autoDensity: true,
    autoStart: false,
    preference: 'webgl',
    // 用得到的部件由 canvasPixiEnvironment 引入，不装默认的全套。
    skipExtensionImports: true,
    // 画进纹理的内容（出图、滤镜、遮罩）按它抗锯齿；主画布的由 CanvasMultisampleBuffer 负责。
    antialias: true,
    backgroundAlpha: 0,
  });
  CanvasMultisampleBuffer.attach(app.renderer);
  drivePixiSchedulerByFrames(app.renderer);
  return app;
}
