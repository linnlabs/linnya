/** 详情里的按钮和链接（标题按钮点了打开文档）保留自己的点击和双击；其余位置的按下按卡片处理。 */
export function isCanvasDocumentDetailControl(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button,a'));
}
