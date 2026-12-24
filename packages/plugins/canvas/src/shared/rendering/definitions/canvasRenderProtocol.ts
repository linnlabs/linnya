export const CANVAS_RENDER_WORKER_ID = 'canvas-render';
export const CANVAS_RENDER_PROTOCOL = 1;
export const CANVAS_RENDER_CHANNELS = Object.freeze({
  request: 'canvas-render:request',
  response: 'canvas-render:response',
  ready: 'canvas-render:ready',
  cancel: 'canvas-render:cancel',
  viewport: 'canvas-render:viewport',
});
/** 输出与隐藏窗口使用同一物理像素预算；分数DPR须先上取整再计量。 */
export const CANVAS_RENDER_VIEWPORT_LIMITS = Object.freeze({
  maxWidth: 16384,
  maxHeight: 16384,
  maxPixels: 16_777_216,
});
