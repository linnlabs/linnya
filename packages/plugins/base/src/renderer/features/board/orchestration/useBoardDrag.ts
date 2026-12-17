import {
  BOARD_BODY_DRAGGING_CLASS,
  useEscapeLayer,
  useFrameLoop,
  useTimer,
} from '@linnya/renderer-ui';
import type { BaseWindowRow } from '@plugin/base/shared';
import { computed, onBeforeUnmount, ref, type Ref } from 'vue';
import type { BaseBoardDragState } from '../definitions/boardTypes';

const DRAG_THRESHOLD_PX = 4;
/** 列间空隙也算作离得最近的那一列，指针横跨两列时落点不会断开一下。 */
const LANE_HIT_SLOP_PX = 16;
const EDGE_AUTOSCROLL_ZONE_PX = 56;
const EDGE_AUTOSCROLL_MAX_STEP_PX = 14;

export interface UseBoardDragOptions {
  readonly scrollHostRef: Ref<HTMLElement | null>;
  readonly onDrop: (state: BaseBoardDragState) => void;
  readonly onUpdateScrollFades: () => void;
}

/**
 * 看板指针拖动控制器：拖起的卡片跟指针悬浮（`BOARD_CLASSES.cardFloating`），原卡调淡留在原处，
 * 并在目标列与目标卡位显示落点指示线；按 Esc 取消，靠边自动横向滚屏。
 */
export function useBoardDrag(options: UseBoardDragOptions) {
  const drag = ref<BaseBoardDragState | null>(null);
  let suppressClick = false;
  const suppressClickReset = useTimer();

  function setBodyDragging(active: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle(BOARD_BODY_DRAGGING_CLASS, active);
  }

  function hitTestDropTarget(clientX: number, clientY: number): {
    readonly laneKeyId: string | null;
    readonly cardIndex: number | null;
    readonly placement: 'before' | 'after';
  } {
    const host = options.scrollHostRef.value;
    if (!host) return { laneKeyId: null, cardIndex: null, placement: 'before' };
    const laneEls = host.querySelectorAll<HTMLElement>('[data-board-lane-key]');
    let matchedLane: HTMLElement | null = null;
    let nearest = LANE_HIT_SLOP_PX;
    for (const el of laneEls) {
      const rect = el.getBoundingClientRect();
      const distance = Math.max(rect.left - clientX, clientX - rect.right, 0);
      if (distance < nearest) {
        matchedLane = el;
        nearest = distance;
      }
    }
    if (!matchedLane || !matchedLane.dataset.boardLaneKey) {
      return { laneKeyId: null, cardIndex: null, placement: 'before' };
    }

    const laneKeyId = matchedLane.dataset.boardLaneKey;
    const cardEls = matchedLane.querySelectorAll<HTMLElement>('[data-board-card-index]');
    let firstCard: { readonly index: number; readonly top: number } | null = null;
    let lastCard: { readonly index: number; readonly bottom: number } | null = null;
    let prevCardAbove: { readonly index: number; readonly bottom: number } | null = null;

    for (const cardEl of cardEls) {
      const idx = Number(cardEl.dataset.boardCardIndex);
      if (!Number.isSafeInteger(idx)) continue;
      const rect = cardEl.getBoundingClientRect();
      if (!firstCard || rect.top < firstCard.top) {
        firstCard = { index: idx, top: rect.top };
      }
      if (!lastCard || rect.bottom > lastCard.bottom) {
        lastCard = { index: idx, bottom: rect.bottom };
      }
      if (clientY >= rect.top && clientY <= rect.bottom) {
        const placement: 'before' | 'after' =
          clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        return { laneKeyId, cardIndex: idx, placement };
      }
      if (rect.bottom < clientY && (!prevCardAbove || rect.bottom > prevCardAbove.bottom)) {
        prevCardAbove = { index: idx, bottom: rect.bottom };
      }
    }

    // 落在卡片间隙或列尾空白时贴靠相邻卡位，只有空列才落到列顶（cardIndex = null）。
    if (prevCardAbove) {
      return { laneKeyId, cardIndex: prevCardAbove.index, placement: 'after' };
    }
    if (firstCard) {
      return { laneKeyId, cardIndex: firstCard.index, placement: 'before' };
    }
    return { laneKeyId, cardIndex: null, placement: 'before' };
  }

  const edgeScrollLoop = useFrameLoop(() => {
    const state = drag.value;
    const host = options.scrollHostRef.value;
    if (!state?.active || !host) return false;
    const rect = host.getBoundingClientRect();
    let delta = 0;
    if (state.x < rect.left + EDGE_AUTOSCROLL_ZONE_PX && host.scrollLeft > 0) {
      const ratio = Math.min(1, (rect.left + EDGE_AUTOSCROLL_ZONE_PX - state.x) / EDGE_AUTOSCROLL_ZONE_PX);
      delta = -Math.ceil(ratio * EDGE_AUTOSCROLL_MAX_STEP_PX);
    } else if (
      state.x > rect.right - EDGE_AUTOSCROLL_ZONE_PX &&
      host.scrollLeft < host.scrollWidth - host.clientWidth
    ) {
      const ratio = Math.min(
        1,
        (state.x - (rect.right - EDGE_AUTOSCROLL_ZONE_PX)) / EDGE_AUTOSCROLL_ZONE_PX
      );
      delta = Math.ceil(ratio * EDGE_AUTOSCROLL_MAX_STEP_PX);
    }
    if (delta === 0) return false;
    host.scrollLeft += delta;
    const hit = hitTestDropTarget(state.x, state.y);
    state.dropLaneKeyId = hit.laneKeyId;
    state.dropCardIndex = hit.cardIndex;
    state.dropPlacement = hit.placement;
    options.onUpdateScrollFades();
    return true;
  });

  function updateEdgeScroll(): void {
    const state = drag.value;
    const host = options.scrollHostRef.value;
    if (!state?.active || !host) {
      edgeScrollLoop.stop();
      return;
    }
    const rect = host.getBoundingClientRect();
    const nearLeft = state.x < rect.left + EDGE_AUTOSCROLL_ZONE_PX && host.scrollLeft > 0;
    const nearRight =
      state.x > rect.right - EDGE_AUTOSCROLL_ZONE_PX &&
      host.scrollLeft < host.scrollWidth - host.clientWidth;
    if (nearLeft || nearRight) edgeScrollLoop.start();
    else edgeScrollLoop.stop();
  }

  function cleanupListeners(): void {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    edgeScrollLoop.stop();
    setBodyDragging(false);
  }

  function onPointerMove(event: PointerEvent): void {
    const state = drag.value;
    if (!state) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.active && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!state.active) {
      state.active = true;
      setBodyDragging(true);
    }
    state.x = event.clientX;
    state.y = event.clientY;
    const hit = hitTestDropTarget(event.clientX, event.clientY);
    state.dropLaneKeyId = hit.laneKeyId;
    state.dropCardIndex = hit.cardIndex;
    state.dropPlacement = hit.placement;
    updateEdgeScroll();
  }

  function onPointerUp(): void {
    const state = drag.value;
    cleanupListeners();
    drag.value = null;
    if (!state?.active) return;
    suppressClick = true;
    suppressClickReset.start(() => {
      suppressClick = false;
    }, 60);
    if (state.dropLaneKeyId) {
      options.onDrop(state);
    }
  }

  function onPointerCancel(): void {
    cleanupListeners();
    drag.value = null;
  }

  function startDrag(
    event: PointerEvent,
    row: BaseWindowRow,
    sourceLaneKeyId: string,
    sourceIndex: number
  ): void {
    if (event.button !== 0) return;
    const cardEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (!cardEl) return;
    const rect = cardEl.getBoundingClientRect();
    drag.value = {
      row,
      sourceLaneKeyId,
      sourceIndex,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      x: event.clientX,
      y: event.clientY,
      active: false,
      dropLaneKeyId: null,
      dropCardIndex: null,
      dropPlacement: 'before',
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  }

  function startSyntheticDrag(params: {
    readonly row: BaseWindowRow;
    readonly sourceLaneKeyId: string;
    readonly sourceIndex: number;
    readonly targetLaneKeyId: string;
    readonly rect: { readonly left: number; readonly top: number; readonly width: number };
    readonly targetX: number;
    readonly targetY: number;
  }): void {
    setBodyDragging(true);
    drag.value = {
      row: params.row,
      sourceLaneKeyId: params.sourceLaneKeyId,
      sourceIndex: params.sourceIndex,
      startX: params.rect.left + 20,
      startY: params.rect.top + 20,
      offsetX: 20,
      offsetY: 20,
      width: params.rect.width,
      x: params.targetX,
      y: params.targetY,
      active: true,
      dropLaneKeyId: params.targetLaneKeyId,
      dropCardIndex: null,
      dropPlacement: 'before',
    };
  }

  function cancelDrag(): void {
    cleanupListeners();
    drag.value = null;
  }

  function swallowClickAfterDrag(event: MouseEvent): void {
    if (!suppressClick) return;
    event.stopPropagation();
    event.preventDefault();
  }

  useEscapeLayer({
    active: computed(() => Boolean(drag.value?.active)),
    onEscape: cancelDrag,
  });

  onBeforeUnmount(() => {
    cleanupListeners();
  });

  return {
    drag,
    startDrag,
    startSyntheticDrag,
    cancelDrag,
    swallowClickAfterDrag,
  };
}
