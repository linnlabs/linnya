// 此模块也由插件轻量入口使用；不导入 Pixi，停用从未打开过的画布无需加载编辑器。
// 独立出图窗口没有项目树，沿用它自己窗口内的单槽复用。
let lifetime = new AbortController();

export function canvasSurfaceRetentionSignal(): AbortSignal {
  return lifetime.signal;
}

export function setCanvasSurfaceRetention(retain: boolean): void {
  if (!retain) lifetime.abort();
  else if (lifetime.signal.aborted) lifetime = new AbortController();
}
