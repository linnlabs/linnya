import { createTimer, onNextFrame, onNextPaint } from '@linnya/renderer-ui';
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
/** 停放结束（被接走或被销毁）时撤掉为它登记的监听、计时和临时显示。 */
let leaving: AbortController | undefined;

/** 停放满这么久还没有画布来接，才换掉最后显示的那一帧：切走又切回来时不为它多画一次。 */
const DISPLAYED_FRAME_RELEASE_DELAY_MS = 5_000;

export function hasParkedCanvasApplication(): boolean {
  return parked !== null;
}

/** 取走停放的应用；停放期间上下文被系统收回（GPU 进程重启、显存紧张）的不能再用，就地销毁。 */
export function takeParkedCanvasApplication(): Application | null {
  leaving?.abort();
  leaving = undefined;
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
  const canvas = app.canvas;
  // 预热好还没用过的应用一直是 1×1，没有显示过的画面可换。
  const displayed = canvas.width > 1;
  app.renderer.resize(1, 1, 1);
  for (const name of canvas.getAttributeNames())
    if (name !== 'width' && name !== 'height') canvas.removeAttribute(name);
  parked = app;
  const left = (leaving = new AbortController());
  // 只监听停放中的应用。接管时取走监听，撤销项目资格不会销毁屏幕上的画布。
  until.addEventListener(
    'abort',
    () => {
      left.abort();
      leaving = undefined;
      parked = null;
      destroyCanvasApplication(app);
    },
    { once: true, signal: left.signal }
  );
  if (!displayed) return;
  const idle = createTimer();
  left.signal.addEventListener('abort', () => idle.cancel(), { once: true });
  idle.start(() => replaceDisplayedFrame(app, left.signal), DISPLAYED_FRAME_RELEASE_DELAY_MS);
}

/**
 * 画布离开页面后，浏览器仍留着它最后显示的那一帧，按当时的尺寸占着显存（2880×1728 约 20 MB）。
 * 缩小缓冲动不到它，只有再显示一帧才会换掉，所以把 1×1 的透明画面放进页面显示一帧再取出来。
 */
function replaceDisplayedFrame(app: Application, left: AbortSignal): void {
  const canvas = app.canvas;
  const takeOut = () => {
    canvas.remove();
    canvas.removeAttribute('style');
  };
  // 窗口隐藏时没有逐帧回调，也不会换掉旧的那一帧：等窗口再次显示才放进页面，隐藏期间不留在里面。
  let cancel = onNextFrame(() => {
    if (isContextLost(app)) return;
    canvas.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;pointer-events:none';
    document.body.append(canvas);
    app.render();
    cancel = onNextPaint(takeOut);
  });
  // 停放在这中间结束：先取出来，再交给新的画布或销毁。
  left.addEventListener(
    'abort',
    () => {
      cancel();
      takeOut();
    },
    { once: true }
  );
}

function isContextLost(app: Application): boolean {
  return !(app.renderer instanceof WebGLRenderer) || app.renderer.context.isLost;
}

function destroyCanvasApplication(app: Application): void {
  app.destroy({ removeView: true }, { children: true, texture: false, context: true });
}
