// Pixi 的静态 uniform polyfill 支持严格 CSP；不放开 script-src unsafe-eval。
import 'pixi.js/unsafe-eval';
// 只装绘制和滤镜，就是 Pixi 给 Worker 环境的那一套。默认的浏览器套装还带指针事件、无障碍和 DOM 叠层：
// 命中由空间索引和原生 DOM 事件负责，用不上它们；它们却从建好应用起就监听整个页面，每次鼠标移动都量一次
// 画布位置，按 Tab 还会往画布旁边插一层元素，停放时也不停。
import 'pixi.js/webworker';
import { Ticker, type Renderer } from 'pixi.js';

// Pixi 的内部调度挂在常开的 Ticker.system 上：只要有渲染器，每次屏幕刷新都回调一次，停放时也不停。
// 它只负责隔一段时间标记“该清理久不使用的纹理了”，清理本身在画完一帧之后才做，所以停掉循环，改为每画一帧推一次。
Ticker.system.autoStart = false;
Ticker.system.stop();

export function drivePixiSchedulerByFrames(renderer: Renderer): void {
  renderer.runners.prerender.add({ prerender: () => Ticker.system.update() });
}
