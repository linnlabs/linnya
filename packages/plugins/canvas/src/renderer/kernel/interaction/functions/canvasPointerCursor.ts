import type {
  CanvasPointerCursor,
  CanvasPointerCursorState,
} from '../../definitions/canvasInteraction';

/**
 * 光标按“正在做的事”优先于“指针下是什么”：拖动中只看拖动方式；平移模式下处处是抓手；
 * 按下未拖动或框选时不随指针下的东西变；空闲时连线是可点的手指，能拖动的卡片是张开的手。
 */
export function readCanvasPointerCursor(
  state: CanvasPointerCursorState
): CanvasPointerCursor | null {
  if (state.draggingCard) return state.copying ? 'copy' : 'grabbing';
  if (state.panning) return 'grabbing';
  if (state.panMode) return 'grab';
  if (state.pressed) return null;
  if (state.overEdge) return 'pointer';
  return state.overMovableCard ? 'grab' : null;
}
