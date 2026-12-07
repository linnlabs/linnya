import type { CanvasCamera, CanvasCardId, CanvasEdgeId, CanvasPoint } from '../../../shared';
import {
  NO_CANVAS_DRAG_HINTS,
  type CanvasInteractionKernel,
  type CanvasKernelIntent,
} from '../definitions/canvasKernel';
import type {
  CanvasInteractionControl,
  CanvasInteractionOptions,
  CanvasPointerGesture,
  CanvasSnapTargets,
} from '../definitions/canvasInteraction';
import { createCanvasSnapTargets, snapCanvasMovementWithGuides } from './functions/canvasSnapping';
import {
  createCanvasDropTargets,
  resolveCanvasDropSections,
  type CanvasDropTargets,
} from './functions/canvasDropSections';
import { canvasPanCamera, canvasZoomCamera } from './functions/canvasNavigationCamera';
import { readCanvasPointerCursor } from './functions/canvasPointerCursor';

/** 手势只修改显示投影并产生意图；一次松手才提交一次业务修改。 */
class CanvasPointerInteraction {
  private readonly canvas: HTMLCanvasElement;
  private surfaceRoot: HTMLElement | null = null;
  private space = false;
  private active: CanvasPointerGesture | null = null;
  private snapTargets: CanvasSnapTargets | null = null;
  private dropTargets: CanvasDropTargets | null = null;
  private hovered: CanvasCardId | null = null;
  private hoveredEdge: CanvasEdgeId | null = null;
  /** 指针正下方能拖动的卡；悬停态在去往外置“+”的通道里会保留，光标不能跟着保留。 */
  private overMovableCard = false;
  private alt = false;
  private lastCursor: string | null = null;
  private cachedRect: DOMRect | null = null;
  private readonly invalidateRect = () => {
    this.cachedRect = null;
  };
  private isReadonly(): boolean {
    return this.options.readonly === true || this.options.readReadonly?.() === true;
  }
  private updateCursor() {
    const target = this.surfaceRoot ?? this.canvas;
    const cursor = readCanvasPointerCursor({
      draggingCard: Boolean(
        this.active?.moved && !this.active.pan && this.active.id && !this.active.locked
      ),
      copying: this.alt,
      panning: Boolean(this.active?.pan && this.active.moved),
      panMode: this.space || Boolean(this.active?.pan) || this.isReadonly(),
      pressed: Boolean(this.active),
      overEdge: this.hoveredEdge !== null,
      overMovableCard: this.overMovableCard,
    });
    if (cursor === this.lastCursor) return;
    this.lastCursor = cursor;
    if (cursor) target.setAttribute('data-canvas-cursor', cursor);
    else target.removeAttribute('data-canvas-cursor');
  }
  private movement(event: PointerEvent, gesture: CanvasPointerGesture) {
    const world = this.kernel.screenToWorld(this.point(event)),
      movement = { x: world.x - gesture.world.x, y: world.y - gesture.world.y };
    return !event.altKey && this.options.readPreferences?.().snapping !== false
      ? snapCanvasMovementWithGuides(this.snapTargets, movement, this.kernel.readCamera().zoom)
      : { delta: movement, guides: [] };
  }
  private point(event: MouseEvent): CanvasPoint {
    const box = this.cachedRect ?? (this.cachedRect = this.canvas.getBoundingClientRect());
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }
  private selectedIds(gesture: CanvasPointerGesture): readonly CanvasCardId[] {
    return gesture.id && gesture.selection.includes(gesture.id)
      ? gesture.selection
      : gesture.id
        ? [gesture.id]
        : [];
  }
  /** 拖动分区时区内可见的卡一起预览；屏外成员由提交方按同一位移补齐。 */
  private movingIds(gesture: CanvasPointerGesture): readonly CanvasCardId[] {
    const ids = this.selectedIds(gesture),
      selected = new Set(ids);
    const members = this.kernel
      .visibleCards()
      .filter(card => card.parentId && selected.has(card.parentId) && !selected.has(card.id));
    return members.length ? [...ids, ...members.map(card => card.id)] : ids;
  }
  private beginMove(gesture: CanvasPointerGesture) {
    if (gesture.origins) return;
    const ids = this.movingIds(gesture);
    gesture.movingIds = ids;
    this.onIntent({ kind: 'select', ids: this.selectedIds(gesture), additive: false });
    // 真正越过拖动阈值时冻结当前视觉位置；不能用已提交的动画终点替代鼠标下的卡片。
    this.kernel.setDragPreview(ids, 0, 0);
    gesture.origins = ids.flatMap(id => {
      const point = this.kernel.readDisplayPosition(id);
      return point ? [{ id, ...point }] : [];
    });
    const visible = this.kernel.visibleCards();
    this.snapTargets = createCanvasSnapTargets(visible, ids);
    this.dropTargets = createCanvasDropTargets(visible, gesture.origins);
  }
  private moveCards(event: PointerEvent, gesture: CanvasPointerGesture): void {
    this.beginMove(gesture);
    const { delta, guides } = this.movement(event, gesture);
    this.kernel.setDragPreview(gesture.movingIds ?? this.movingIds(gesture), delta.x, delta.y);
    // 参考线与拖入分区描边同一次移动算出、一起替换，参考线层每次移动只重画一遍。
    this.kernel.setDragHints({
      guides,
      sections: resolveCanvasDropSections(this.dropTargets, delta),
    });
  }
  /** 鼠标从悬停卡片滑向卡边外置 `+` 按钮途中保留悬停态，避免跨过 10px 缝隙时按钮瞬间消失。 */
  private insideHoveredAnchorCorridor(world: CanvasPoint): boolean {
    if (!this.hovered) return false;
    const card =
      this.kernel.readCard?.(this.hovered) ??
      this.kernel.visibleCards().find(item => item.id === this.hovered);
    if (!card || card.type === 'section') return false;
    const zoom = Math.max(0.02, this.kernel.readCamera().zoom);
    const reach = 22 / zoom,
      halfBand = 16 / zoom;
    const cx = card.x + card.width / 2,
      cy = card.y + card.height / 2;
    return (
      (Math.abs(world.x - cx) <= halfBand &&
        ((world.y >= card.y - reach && world.y <= card.y) ||
          (world.y >= card.y + card.height && world.y <= card.y + card.height + reach))) ||
      (Math.abs(world.y - cy) <= halfBand &&
        ((world.x >= card.x - reach && world.x <= card.x) ||
          (world.x >= card.x + card.width && world.x <= card.x + card.width + reach)))
    );
  }
  private hoverAt(event: PointerEvent) {
    const world = this.kernel.screenToWorld(this.point(event)),
      card = this.kernel.hitTest(world);
    this.overMovableCard = Boolean(card && !card.locked);
    if (!card && this.insideHoveredAnchorCorridor(world)) {
      this.updateCursor();
      return;
    }
    this.hover(card?.id ?? null, card ? null : (this.kernel.hitTestEdge(world)?.id ?? null));
  }
  private cancel = () => {
    if (this.active) {
      this.onIntent({ kind: 'editing', ids: this.selectedIds(this.active), active: false });
      this.onIntent({ kind: 'select', ids: this.active.selection, additive: false });
      if (this.canvas.hasPointerCapture(this.active.pointer))
        this.canvas.releasePointerCapture(this.active.pointer);
    }
    this.active = null;
    this.snapTargets = null;
    this.dropTargets = null;
    this.space = false;
    this.updateCursor();
    this.hover(null);
    this.kernel.setBrush(null);
    this.kernel.setDragHints(NO_CANVAS_DRAG_HINTS);
    this.kernel.clearDragPreview();
  };
  private down = (event: PointerEvent): void => {
    if (event.button !== 0 && event.button !== 1) return;
    this.cachedRect = null;
    // 开始任何手势时停在当前飞行相机，世界起点不能在3px阈值期间继续自行移动。
    this.kernel.setCamera(this.kernel.readCamera());
    const screen = this.point(event);
    const world = this.kernel.screenToWorld(screen);
    const card = this.kernel.hitTest(world);
    this.active = {
      pointer: event.pointerId,
      screen,
      world,
      camera: this.kernel.readCamera(),
      id: card?.id ?? null,
      edgeId: card ? null : (this.kernel.hitTestEdge(world)?.id ?? null),
      pan: this.isReadonly() || this.space || event.button === 1,
      locked: card?.locked ?? false,
      selection: this.kernel.readSelection(),
      additive: event.shiftKey,
      moved: false,
      origins: null,
      movingIds: null,
    };
    this.alt = event.altKey;
    this.updateCursor();
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.focus({ preventScroll: true });
    this.kernel.setBrush(null);
    if (!this.active.pan && card && !card.locked)
      this.onIntent({ kind: 'editing', ids: this.selectedIds(this.active), active: true });
  };
  private move = (event: PointerEvent): void => {
    const gesture = this.active;
    if (!gesture) {
      this.hoverAt(event);
      return;
    }
    if (this.isReadonly() && !gesture.pan) {
      this.cancel();
      return;
    }
    if (gesture.pointer !== event.pointerId) return;
    if (event.altKey !== this.alt) {
      this.alt = event.altKey;
      this.updateCursor();
    }
    const current = this.point(event);
    if (
      Math.hypot(current.x - gesture.screen.x, current.y - gesture.screen.y) < 3 &&
      !gesture.moved
    )
      return;
    if (!gesture.moved) {
      gesture.moved = true;
      this.updateCursor();
    }
    if (gesture.pan) {
      const camera = {
        ...gesture.camera,
        x: gesture.camera.x + current.x - gesture.screen.x,
        y: gesture.camera.y + current.y - gesture.screen.y,
      };
      this.kernel.setCamera(camera);
      this.onIntent({ kind: 'camera', camera });
      return;
    }
    const world = this.kernel.screenToWorld(current);
    if (gesture.id && !gesture.locked) {
      this.moveCards(event, gesture);
      return;
    }
    if (gesture.id || gesture.edgeId) return;
    const rectangle = {
      x: Math.min(gesture.world.x, world.x),
      y: Math.min(gesture.world.y, world.y),
      width: Math.abs(world.x - gesture.world.x),
      height: Math.abs(world.y - gesture.world.y),
    };
    this.kernel.setBrush(rectangle);
    const right = rectangle.x + rectangle.width,
      bottom = rectangle.y + rectangle.height;
    const ids = this.kernel
      .visibleCards()
      .filter(card =>
        // 分区必须整块框住才选中，否则从区内空白处起框就会把整个分区带上。
        event.metaKey || event.ctrlKey || card.type === 'section'
          ? card.x >= rectangle.x &&
            card.y >= rectangle.y &&
            card.x + card.width <= right &&
            card.y + card.height <= bottom
          : card.x <= right &&
            card.x + card.width >= rectangle.x &&
            card.y <= bottom &&
            card.y + card.height >= rectangle.y
      )
      .map(card => card.id);
    this.onIntent({
      kind: 'select',
      ids: gesture.additive ? [...new Set([...gesture.selection, ...ids])] : ids,
      additive: false,
    });
  };
  private up = (event: PointerEvent): void => {
    const gesture = this.active;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    if (this.isReadonly() && !gesture.pan) {
      this.cancel();
      return;
    }
    this.active = null;
    this.kernel.setBrush(null);
    if (!gesture.pan && gesture.id && !gesture.locked && gesture.moved) {
      const { delta } = this.movement(event, gesture);
      const positions = (gesture.origins ?? []).map(origin => ({
        id: origin.id,
        x: origin.x + delta.x,
        y: origin.y + delta.y,
      }));
      this.onIntent({
        kind: 'move',
        ids: this.selectedIds(gesture),
        positions,
        dx: delta.x,
        dy: delta.y,
        copy: event.altKey,
      });
      // 提交完成前保留编辑保护；feature 在真实提交/失败收口后释放。
    } else if (!gesture.pan && !gesture.moved) {
      if (gesture.edgeId) this.onIntent({ kind: 'select-edge', id: gesture.edgeId });
      else
        this.onIntent({
          kind: 'select',
          ids: gesture.id ? [gesture.id] : [],
          additive: gesture.additive,
        });
      this.onIntent({ kind: 'editing', ids: this.selectedIds(gesture), active: false });
    }
    if (this.canvas.hasPointerCapture(event.pointerId))
      this.canvas.releasePointerCapture(event.pointerId);
    this.kernel.setDragHints(NO_CANVAS_DRAG_HINTS);
    this.snapTargets = null;
    this.dropTargets = null;
    this.updateCursor();
  };
  private wheel = (event: WheelEvent): void => {
    event.preventDefault();
    const camera = this.kernel.readCamera();
    let next: CanvasCamera;
    if (event.ctrlKey || event.metaKey || this.options.readPreferences?.().wheelZoom) {
      next = canvasZoomCamera(camera, this.point(event), event.deltaY);
    } else next = canvasPanCamera(camera, -event.deltaX, -event.deltaY);
    this.kernel.setCamera(next);
    this.onIntent({ kind: 'camera', camera: next });
  };
  private keyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    // 拖动途中按下或松开 Alt 也要马上换光标，不等下一次指针移动。
    if (event.key === 'Alt' && this.active) {
      this.alt = true;
      this.updateCursor();
    }
    if (event.code === 'Space') {
      this.space = true;
      this.updateCursor();
      if (event.target === this.canvas) event.preventDefault();
    }
    if (event.key === 'Escape' && this.active) {
      event.preventDefault();
      this.cancel();
    }
  };
  private keyUp = (event: KeyboardEvent) => {
    if (event.key === 'Alt' && this.alt) {
      this.alt = false;
      this.updateCursor();
    }
    if (event.code === 'Space') {
      this.space = false;
      this.updateCursor();
    }
  };
  private open = (event: MouseEvent) => {
    if (this.isReadonly()) return;
    const card = this.kernel.hitTest(this.kernel.screenToWorld(this.point(event)));
    if (card) this.onIntent({ kind: 'open', id: card.id });
  };
  private hover(id: CanvasCardId | null, edgeId: CanvasEdgeId | null = null) {
    if (id === null) this.overMovableCard = false;
    if (id === this.hovered && edgeId === this.hoveredEdge) {
      this.updateCursor();
      return;
    }
    this.hovered = id;
    this.hoveredEdge = edgeId;
    this.updateCursor();
    this.kernel.setHoveredCard(id);
    this.kernel.setHoveredEdge(edgeId);
    this.onIntent({ kind: 'hover', id, edgeId });
  }
  private isCardOverlayTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      Boolean(target.closest('.canvas-connection-anchor, .canvas-card-resize-zone'))
    );
  }
  private leave = (event: PointerEvent) => {
    if (this.active) return;
    if (this.isCardOverlayTarget(event.relatedTarget)) return;
    this.hover(null);
  };
  private surfaceMove = (event: PointerEvent) => {
    if (this.active || event.target === this.canvas) return;
    if (!this.isCardOverlayTarget(event.target)) this.hover(null);
  };
  private surfaceLeave = () => {
    if (!this.active) this.hover(null);
  };
  private context = (event: MouseEvent) => {
    if (this.isReadonly()) return;
    event.preventDefault();
    const world = this.kernel.screenToWorld(this.point(event)),
      card = this.kernel.hitTest(world);
    this.onIntent({
      kind: 'context',
      point: world,
      id: card?.id ?? null,
      edgeId: card ? null : (this.kernel.hitTestEdge(world)?.id ?? null),
    });
  };
  constructor(
    private readonly kernel: CanvasInteractionKernel,
    private readonly onIntent: (intent: CanvasKernelIntent) => void,
    private readonly options: CanvasInteractionOptions
  ) {
    this.canvas = kernel.canvas;
  }
  install(): CanvasInteractionControl {
    this.surfaceRoot = this.canvas.closest<HTMLElement>('.linnya-canvas');
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(this.invalidateRect) : null;
    resizeObserver?.observe(this.canvas);
    this.canvas.addEventListener('pointerenter', this.invalidateRect);
    this.canvas.addEventListener('pointerdown', this.down);
    this.canvas.addEventListener('pointermove', this.move);
    this.canvas.addEventListener('pointerup', this.up);
    this.canvas.addEventListener('pointercancel', this.cancel);
    this.canvas.addEventListener('wheel', this.wheel, { passive: false });
    this.canvas.addEventListener('dblclick', this.open);
    this.canvas.addEventListener('contextmenu', this.context);
    this.canvas.addEventListener('pointerleave', this.leave);
    this.surfaceRoot?.addEventListener('pointermove', this.surfaceMove);
    this.surfaceRoot?.addEventListener('pointerleave', this.surfaceLeave);
    window.addEventListener('resize', this.invalidateRect);
    window.addEventListener('scroll', this.invalidateRect, true);
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    window.addEventListener('blur', this.cancel);
    const dispose = () => {
      resizeObserver?.disconnect();
      this.cachedRect = null;
      this.lastCursor = null;
      this.canvas.removeEventListener('pointerenter', this.invalidateRect);
      this.canvas.removeEventListener('pointerdown', this.down);
      this.canvas.removeEventListener('pointermove', this.move);
      this.canvas.removeEventListener('pointerup', this.up);
      this.canvas.removeEventListener('pointercancel', this.cancel);
      this.canvas.removeEventListener('wheel', this.wheel);
      this.canvas.removeEventListener('dblclick', this.open);
      this.canvas.removeEventListener('contextmenu', this.context);
      this.canvas.removeEventListener('pointerleave', this.leave);
      this.surfaceRoot?.removeEventListener('pointermove', this.surfaceMove);
      this.surfaceRoot?.removeEventListener('pointerleave', this.surfaceLeave);
      this.surfaceRoot?.removeAttribute('data-canvas-cursor');
      this.canvas.removeAttribute('data-canvas-cursor');
      this.surfaceRoot = null;
      window.removeEventListener('resize', this.invalidateRect);
      window.removeEventListener('scroll', this.invalidateRect, true);
      window.removeEventListener('keydown', this.keyDown);
      window.removeEventListener('keyup', this.keyUp);
      window.removeEventListener('blur', this.cancel);
    };
    return { press: this.down, dispose };
  }
}

export function installCanvasInteraction(
  kernel: CanvasInteractionKernel,
  onIntent: (intent: CanvasKernelIntent) => void,
  options: CanvasInteractionOptions = {}
): CanvasInteractionControl {
  return new CanvasPointerInteraction(kernel, onIntent, options).install();
}
