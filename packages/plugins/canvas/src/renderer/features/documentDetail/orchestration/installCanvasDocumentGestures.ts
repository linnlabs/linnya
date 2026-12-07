import type { CanvasDocumentDetailPort } from '../definitions/documentDetail';
import { isCanvasDocumentDetailControl } from '../functions/canvasDocumentDetailControl';

// 与画布拖动阈值相同（3 屏幕像素，见画布 README“3px 后才拖动”）：从按钮上按下，移过它才算拖卡，不然算点按钮。
const DRAG_THRESHOLD_PX = 3;

/**
 * 详情盖住卡面，画布手势照常：左键按下交给画布（拖动移动卡片、Shift 点选、Alt 拖复制，与未选中时一致），
 * 普通滚轮滚正文，捏合/Command 滚轮缩放、Space/中键拖动平移画布。只读 DOM 不需要编辑器的 Space 事务回退。
 */
export function installCanvasDocumentGestures(
  host: HTMLElement,
  port: Pick<CanvasDocumentDetailPort, 'navigate' | 'press'>
) {
  let space = false,
    drag: { pointerId: number; x: number; y: number } | null = null,
    // 按在按钮上的那次按下先留着：交给画布会被画布捕获指针，按钮就收不到点击（标题点了要打开文档）。
    held: PointerEvent | null = null;
  const clear = () => {
    if (drag && host.hasPointerCapture(drag.pointerId)) host.releasePointerCapture(drag.pointerId);
    drag = null;
    held = null;
    space = false;
    host.style.cursor = '';
  };
  const downKey = (event: KeyboardEvent) => {
    if (
      event.code !== 'Space' ||
      event.isComposing ||
      (event.target instanceof Element &&
        event.target.closest('button,input,textarea,select,[contenteditable=true]'))
    )
      return;
    event.preventDefault();
    space = true;
  };
  const upKey = (event: KeyboardEvent) => {
    if (event.code === 'Space') clear();
  };
  const down = (event: PointerEvent) => {
    if (event.button === 1 || (event.button === 0 && space)) {
      event.preventDefault();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      host.setPointerCapture(event.pointerId);
      host.style.cursor = 'grabbing';
      return;
    }
    if (event.button !== 0) return;
    if (isCanvasDocumentDetailControl(event.target)) {
      held = event;
      return;
    }
    // 画布接手时把焦点放在画布上；不拦默认动作的话，浏览器随后会把焦点给可聚焦的详情，
    // 详情又把按键留在自己这里，拖完卡按 Cmd+Z 撤销不了。
    event.preventDefault();
    port.press(event);
  };
  const move = (event: PointerEvent) => {
    if (
      held?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - held.clientX, event.clientY - held.clientY) >= DRAG_THRESHOLD_PX
    ) {
      // 从按下的位置起算，画布按同一起点和阈值接着拖，卡片不会少走这几像素。
      port.press(held);
      held = null;
      return;
    }
    if (drag?.pointerId !== event.pointerId) return;
    port.navigate({ kind: 'pan', dx: event.clientX - drag.x, dy: event.clientY - drag.y });
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const wheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    port.navigate({
      kind: 'zoom',
      clientX: event.clientX,
      clientY: event.clientY,
      deltaY: event.deltaY,
    });
  };
  host.addEventListener('keydown', downKey);
  host.ownerDocument.addEventListener('keyup', upKey);
  host.addEventListener('pointerdown', down);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerup', clear);
  host.addEventListener('pointercancel', clear);
  host.addEventListener('wheel', wheel, { passive: false });
  host.ownerDocument.defaultView?.addEventListener('blur', clear);
  return () => {
    clear();
    host.removeEventListener('keydown', downKey);
    host.ownerDocument.removeEventListener('keyup', upKey);
    host.removeEventListener('pointerdown', down);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerup', clear);
    host.removeEventListener('pointercancel', clear);
    host.removeEventListener('wheel', wheel);
    host.ownerDocument.defaultView?.removeEventListener('blur', clear);
  };
}
