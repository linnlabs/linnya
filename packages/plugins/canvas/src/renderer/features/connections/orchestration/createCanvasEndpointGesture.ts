import type { CanvasPoint } from '@plugin/canvas/shared';
import { commitCanvasEndpointGesture } from './commitCanvasEndpointGesture';
import type {
  CanvasEndpointGesture,
  CanvasEndpointStart,
  CanvasEndpointGestureOptions,
} from '../definitions/canvasConnections';
import { canvasEndpointAt } from '../functions/canvasConnectionAnchors';
import {
  resolveCanvasConnectionLanding,
  resolveQuickCreateTarget,
} from '../functions/canvasConnectionPreview';

function readWorldPoint(
  canvas: HTMLCanvasElement,
  event: PointerEvent,
  screenToWorld: (p: CanvasPoint) => CanvasPoint
): CanvasPoint {
  const bounds = canvas.getBoundingClientRect();
  return screenToWorld({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
}

function toggleConnectingClass(canvas: HTMLCanvasElement, connecting: boolean): void {
  canvas.closest('.linnya-canvas')?.classList.toggle('is-connecting', connecting);
}

function buildEndpointPreview(
  origin: CanvasPoint,
  point: CanvasPoint,
  previous: ReturnType<CanvasEndpointGestureOptions['kernel']['hitTest']>,
  options: Pick<CanvasEndpointGestureOptions, 'kernel' | 'anchorInset'>
) {
  const zoom = options.kernel.readCamera().zoom,
    inset = options.anchorInset(zoom),
    hit = options.kernel.hitTest(point);
  const rawTarget =
    (hit && hit.type !== 'section' ? hit : null) ??
    (previous &&
    previous.type !== 'section' &&
    canvasEndpointAt(point, [previous], zoom, inset).kind === 'card'
      ? previous
      : null);
  const landing = resolveCanvasConnectionLanding({ origin, point, target: rawTarget, zoom, inset });
  return {
    from: origin,
    to: landing.point,
    target: landing.target,
    targetSide: landing.targetSide,
    snapped: landing.snapped,
  };
}

export function createCanvasEndpointGesture(options: CanvasEndpointGestureOptions) {
  const { session, kernel, state, report, createText, anchorInset } = options;
  let active: CanvasEndpointGesture | null = null;
  const endpointAt = (point: CanvasPoint, cards: Parameters<typeof canvasEndpointAt>[1]) => {
    const zoom = kernel.readCamera().zoom;
    return canvasEndpointAt(
      point,
      cards.filter(card => card.type !== 'section'),
      zoom,
      anchorInset(zoom)
    );
  };
  const release = () => {
    if (!active) return null;
    const gesture = active;
    active = null;
    gesture.target.removeEventListener('pointermove', move);
    gesture.target.removeEventListener('pointerup', up);
    gesture.target.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', escape, true);
    if (gesture.target.hasPointerCapture(gesture.pointer))
      gesture.target.releasePointerCapture(gesture.pointer);
    toggleConnectingClass(kernel.canvas, false);
    state.setPreview(null);
    kernel.setHoveredCard(null);
    return gesture;
  };
  const unprotect = (gesture: CanvasEndpointGesture) =>
    gesture.edge ? session.protect(gesture.edge.id, [], 'line-endpoint') : Promise.resolve();
  const cancel = () => {
    const gesture = release();
    if (gesture) void unprotect(gesture).catch(report);
  };
  const move = (event: PointerEvent) => {
    if (session.state.snapshot.value?.integrity?.readOnly) return cancel();
    if (!active || event.pointerId !== active.pointer) return;
    if (Math.hypot(event.clientX - active.screen.x, event.clientY - active.screen.y) >= 3)
      toggleConnectingClass(kernel.canvas, true);
    const point = readWorldPoint(kernel.canvas, event, kernel.screenToWorld);
    const next = buildEndpointPreview(active.origin, point, state.preview.value?.target ?? null, {
      kernel,
      anchorInset,
    });
    state.setPreview(next);
    kernel.setHoveredCard(next.target?.id ?? null);
  };
  const up = (event: PointerEvent) => {
    if (!active || event.pointerId !== active.pointer) return;
    if (session.state.snapshot.value?.integrity?.readOnly) return cancel();
    const gesture = release();
    if (!gesture) return;
    if (Math.hypot(event.clientX - gesture.screen.x, event.clientY - gesture.screen.y) < 3) {
      if (gesture.edge) return void unprotect(gesture).catch(report);
      const quickPoint = resolveQuickCreateTarget(
        gesture.from,
        session.state.snapshot.value?.elements ?? [],
        kernel.visibleCards()
      );
      if (quickPoint) void createText(quickPoint, gesture.from).catch(report);
      return;
    }
    const point = readWorldPoint(kernel.canvas, event, kernel.screenToWorld);
    const target = endpointAt(point, kernel.visibleCards());
    const completed = commitCanvasEndpointGesture({ session, gesture, target, point, createText });
    if (gesture.edge)
      void completed.catch(report).finally(() => void unprotect(gesture).catch(report));
    else void completed.catch(report);
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };
  return {
    start(input: CanvasEndpointStart) {
      const { event, from, origin } = input,
        edge = input.kind === 'reattach' ? input.edge : null,
        field = input.kind === 'reattach' ? input.field : 'to';
      if (
        event.button !== 0 ||
        edge?.locked ||
        session.state.snapshot.value?.integrity?.readOnly ||
        !(event.currentTarget instanceof HTMLElement)
      )
        return;
      cancel();
      const target = event.currentTarget;
      active = {
        pointer: event.pointerId,
        target,
        edge,
        field,
        from,
        origin,
        screen: { x: event.clientX, y: event.clientY },
      };
      target.setPointerCapture(event.pointerId);
      target.addEventListener('pointermove', move);
      target.addEventListener('pointerup', up);
      target.addEventListener('pointercancel', cancel);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', escape, true);
      state.setPreview({ from: origin, to: origin });
      if (edge) void session.protect(edge.id, [field], 'line-endpoint').catch(report);
    },
    dispose: cancel,
  };
}
