import type { CanvasCard, CanvasCommand, CanvasRectangle } from '@plugin/canvas/shared';
import type { CanvasResizeEdge, CanvasResizeGesture } from '../definitions/cardResizing';

/** 选中卡片描边上的八个改尺寸区域，四角在前，便于叠放时角压住边。 */
export const CANVAS_RESIZE_EDGES: readonly CanvasResizeEdge[] = [
  'n',
  's',
  'e',
  'w',
  'nw',
  'ne',
  'sw',
  'se',
];

/** 按拖动的边或角算出新外框：被拖的边跟随指针，对边固定；Shift 保持原比例。 */
export function resolveCanvasResize(
  gesture: Pick<CanvasResizeGesture, 'card' | 'edge' | 'clientX' | 'clientY' | 'zoom'>,
  event: Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey'>
) {
  const { card, edge } = gesture;
  const east = edge.includes('e'),
    west = edge.includes('w'),
    north = edge.includes('n'),
    south = edge.includes('s');
  const dx = (event.clientX - gesture.clientX) / gesture.zoom,
    dy = (event.clientY - gesture.clientY) / gesture.zoom;
  let width = Math.max(80, card.width + (east ? dx : west ? -dx : 0));
  let height = Math.max(60, card.height + (south ? dy : north ? -dy : 0));
  if (event.shiftKey) {
    const ratio = card.width / card.height;
    const horizontal = east || west,
      vertical = north || south;
    if (horizontal && !vertical) height = width / ratio;
    else if (vertical && !horizontal) width = height * ratio;
    else if (width / height > ratio) height = width / ratio;
    else width = height * ratio;
  }
  return {
    x: west ? card.x + card.width - width : card.x,
    y: north ? card.y + card.height - height : card.y,
    width,
    height,
  };
}

/** 只有用户主动改高才退出自动高度，横向改宽与实测高度在同一条命令里落地。 */
export function canvasResizeCommand(
  card: CanvasCard,
  size: CanvasRectangle,
  keepAuto: boolean
): CanvasCommand {
  return {
    op: 'update',
    id: card.id,
    baseRevision: card.revision,
    patch: {
      ...(size.x !== card.x ? { x: size.x } : {}),
      ...(size.y !== card.y ? { y: size.y } : {}),
      width: size.width,
      height: size.height,
      ...(card.type === 'text' && !keepAuto ? { data: { ...card.data, heightMode: 'fixed' } } : {}),
    },
  };
}
