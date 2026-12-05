import {
  type CanvasArrangeRequest,
  type CanvasEndpoint,
  type CanvasPoint,
} from '@plugin/canvas/shared';
import type { CanvasSize } from '../definitions/canvasPlacement';
import { requireWritableCanvas } from '../features/canvasDocument';
import { findCanvasOpenPlacement } from '../functions/findCanvasOpenPlacement';
import { canvasTextCreationRectangle } from '../features/textCreation';
import { createCanvasTreeCreation } from './createCanvasTreeCreation';

import type { CanvasSurfaceCreationOptions } from './definitions/canvasSurfaceComposition';

/** 新建文本/树节点共享切换保存、可写校验和初始位置流程。 */
export function createCanvasSurfaceCreation({
  options,
  base,
  rendering,
  drafts,
  opening,
  connections,
  readViewport,
}: CanvasSurfaceCreationOptions) {
  const { session, layout, selection, state, cards } = base;
  const { kernel } = rendering;
  /**
   * 工具条插入（没给落点）时的新元素左上角：视口中心附近不压住已有元素的空地。
   * 卡片只避开卡片（分区是底）；新分区连已有分区一起避开，免得叠出两层底。
   * 视口里满了、空地只能落在视口外时，先把画面移过去，新元素一出现就完整可见。
   */
  const placeInView = (size: CanvasSize, avoidSections = false): CanvasPoint => {
    // 留出与“显露”相同的 28px 屏幕边距：落在边距内的空地不需要再移动画面。
    const margin = 28,
      start = kernel.screenToWorld({ x: margin, y: margin }),
      end = kernel.screenToWorld({
        x: options.host.clientWidth - margin,
        y: options.host.clientHeight - margin,
      });
    const point = findCanvasOpenPlacement({
      center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      size,
      obstacles: avoidSections ? cards() : cards().filter(card => card.type !== 'section'),
      visible: { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y },
    });
    readViewport().revealRectangle({ ...point, ...size });
    return point;
  };
  const { creation, finish, setDirty } = drafts;
  async function createText(
    point?: CanvasPoint,
    text = '',
    from: CanvasEndpoint | null = null,
    arrangement: CanvasArrangeRequest['options'] | null = null
  ) {
    opening.cancel();
    requireWritableCanvas(session.state.snapshot.value);
    if (!(await finish()) || !(await connections.saveLabel())) return;
    const target = point ?? placeInView(canvasTextCreationRectangle({ x: 0, y: 0 }, null));
    state.setHovered(null);
    kernel.setHoveredCard(null);
    selection.select([]);
    kernel.setSelection([]);
    await connections.select(null);
    const draft = creation.begin(target, from, text, arrangement);
    if (from) readViewport().revealRectangle(draft);
    setDirty();
    return draft;
  }
  const createTree = createCanvasTreeCreation({
    finish,
    plan: kind => layout?.planTree(selection.ids.value, kind) ?? null,
    create: plan => createText(plan.point, '', plan.from, plan.options),
    reveal: rectangle => readViewport().revealRectangle(rectangle),
  });
  return { createText, createTree, placeInView };
}
