import type { CanvasCard } from '@plugin/canvas/shared';
import type { CanvasDocumentSession } from '../../canvasDocument';
import type {
  CanvasResizeDisplay,
  CanvasResizeEdge,
  CanvasResizeGesture,
} from '../definitions/cardResizing';
import { createCanvasResizeState } from '../store/createCanvasResizeState';
import { canvasResizeCommand, resolveCanvasResize } from '../functions/resolveCanvasResize';

export function createCanvasCardResize(
  session: Pick<CanvasDocumentSession, 'commit' | 'protect'>,
  report: (error: unknown) => void,
  measureAutoHeight: (
    card: Extract<CanvasCard, { type: 'text' }>,
    width: number,
    signal: AbortSignal
  ) => Promise<number | null>
) {
  const state = createCanvasResizeState();
  let gesture: CanvasResizeGesture | null = null;
  let settling: AbortController | null = null;
  const releasePointer = (active: CanvasResizeGesture) => {
    active.target.removeEventListener('pointermove', move);
    active.target.removeEventListener('pointerup', up);
    active.target.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', escape, true);
    window.removeEventListener('blur', cancel);
    if (active.target.hasPointerCapture(active.pointer))
      active.target.releasePointerCapture(active.pointer);
  };
  const finish = (active: CanvasResizeGesture) => {
    gesture = null;
    settling = null;
    state.set(null);
    active.display.clear();
    void session.protect(active.card.id, [], 'resize').catch(report);
  };
  const cancel = () => {
    if (!gesture) return;
    if (settling) settling.abort();
    else releasePointer(gesture);
    finish(gesture);
  };
  const move = (event: PointerEvent) => {
    if (gesture?.pointer !== event.pointerId) return;
    const size = resolveCanvasResize(gesture, event);
    state.set(size);
    gesture.display.show(size);
  };
  const up = async (event: PointerEvent) => {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const active = gesture;
    const { card, edge } = active;
    const size = resolveCanvasResize(active, event);
    const keepAuto =
      (edge === 'e' || edge === 'w') && card.type === 'text' && card.data.heightMode === 'auto';
    // 松手即释放指针，预览和字段保护留到新尺寸落地。切走或再次拖动时取消旧测量。
    releasePointer(active);
    settling = new AbortController();
    const { signal } = settling;
    try {
      const measured = keepAuto ? await measureAutoHeight(card, size.width, signal) : null;
      signal.throwIfAborted();
      const next = { ...size, height: measured ?? size.height };
      await session.commit([canvasResizeCommand(card, next, keepAuto)]);
    } catch (error) {
      // 取消只终止测量，已发出的提交若被拒绝，仍应把真实错误交给画布。
      if (!signal.aborted || error !== signal.reason) report(error);
    } finally {
      if (!signal.aborted) finish(active);
    }
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  return {
    state,
    start(
      card: CanvasCard,
      event: PointerEvent,
      {
        edge,
        zoom,
        display,
      }: { edge: CanvasResizeEdge; zoom: number; display: CanvasResizeDisplay }
    ) {
      if (card.locked || event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
        return;
      cancel();
      gesture = {
        card,
        edge,
        pointer: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        target: event.currentTarget,
        zoom,
        display,
      };
      gesture.target.setPointerCapture(event.pointerId);
      state.set(card);
      gesture.target.addEventListener('pointermove', move);
      gesture.target.addEventListener('pointerup', up);
      gesture.target.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', escape, true);
      window.addEventListener('blur', cancel);
      void session
        .protect(
          card.id,
          card.type === 'text'
            ? ['x', 'y', 'width', 'height', 'data']
            : ['x', 'y', 'width', 'height'],
          'resize'
        )
        .catch(report);
    },
    dispose: cancel,
  };
}
