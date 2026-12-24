import { WebGLRenderer, type Application } from 'pixi.js';
import { canvasSurfaceRetentionSignal } from '../../canvasSurfaceRetention';

/**
 * 关掉画布后停放一个 Pixi 应用（连同 WebGL 上下文和已经编译好的着色器），下一次打开直接接上。
 *
 * 每次打开都新建应用时，主线程要同步等 GPU 进程建好上下文、再编译链接着色器：复杂画布实测冻结 94–110 ms，
 * 会话里第一次打开约 200 ms，编辑区在这段时间里空白、点击没有反应。
 *
 * 停放时显示缓冲缩到 1×1：全尺寸（2880×1764 物理像素，四张轮换）在 GPU 进程里约占 76 MiB。
 * 抗锯齿缓冲仍按最后一帧 5 秒后归还，这段时间里打开下一张画布可以直接接着用。
 * 接上时恢复尺寸的重新分配由 GPU 进程在后台完成，主线程只在同步调用处才会等它。
 *
 * 只停放一个：同时开着两个画布（例如历史预览）时第二个照常新建，关掉后多出来的那个直接销毁。
 * 同一页面里的模块状态，隐藏出图窗口有它自己的一份。
 */
let parked: Application | null = null;
let stopListeningForAbort: (() => void) | undefined;

export function hasParkedCanvasApplication(): boolean {
  return parked !== null;
}

/** 取走停放的应用；停放期间上下文被系统收回（GPU 进程重启、显存紧张）的不能再用，就地销毁。 */
export function takeParkedCanvasApplication(): Application | null {
  stopListeningForAbort?.();
  stopListeningForAbort = undefined;
  const app = parked;
  parked = null;
  if (app && isContextLost(app)) {
    destroyCanvasApplication(app);
    return null;
  }
  return app;
}

/**
 * kernel 销毁后交还应用。场景子节点按原来的销毁方式释放（纹理由各缓存 owner 自己释放），
 * 元素上上一张画布留下的属性、样式和类名全部去掉；监听器由各 owner 在关闭时自己移除。
 */
export function parkCanvasApplication(
  app: Application,
  until = canvasSurfaceRetentionSignal()
): void {
  if (until.aborted || parked || isContextLost(app)) {
    destroyCanvasApplication(app);
    return;
  }
  for (const child of app.stage.removeChildren())
    child.destroy({ children: true, texture: false, context: true });
  app.renderer.resize(1, 1, 1);
  const canvas = app.canvas;
  for (const name of canvas.getAttributeNames())
    if (name !== 'width' && name !== 'height') canvas.removeAttribute(name);
  parked = app;
  // 只监听停放中的应用。接管时取走监听，撤销项目资格不会销毁屏幕上的画布。
  const release = () => {
    parked = null;
    stopListeningForAbort = undefined;
    destroyCanvasApplication(app);
  };
  until.addEventListener('abort', release, { once: true });
  stopListeningForAbort = () => until.removeEventListener('abort', release);
}

function isContextLost(app: Application): boolean {
  return !(app.renderer instanceof WebGLRenderer) || app.renderer.context.isLost;
}

function destroyCanvasApplication(app: Application): void {
  app.destroy({ removeView: true }, { children: true, texture: false, context: true });
}
