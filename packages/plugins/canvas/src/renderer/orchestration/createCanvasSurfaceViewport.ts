import { NO_CANVAS_VIEWPORT_INSETS } from '../kernel/navigation';
import { createCanvasViewportCommands } from './createCanvasViewportCommands';
import type { CanvasSurfaceViewportOptions } from './definitions/canvasSurfaceComposition';

/**
 * 把视口命令接到这块画布上：从会话读卡片与元素，经选区切换选中卡或线，
 * 并按页面报来的浮层遮挡（命令条、底栏）摆放相机；页面没有浮层时四边不留额外空间。
 */
export function createCanvasSurfaceViewport({
  options,
  base,
  rendering,
  selection,
}: CanvasSurfaceViewportOptions) {
  return createCanvasViewportCommands({
    kernel: rendering.kernel,
    setCamera: base.state.setCamera,
    refresh: rendering.refreshView,
    cards: base.cards,
    selected: base.selected,
    elements: () => base.session.state.snapshot.value?.elements ?? [],
    select: selection.trySelect,
    selectEdge: async id => {
      await selection.connections.select(id);
      return selection.connections.selected.value?.id === id;
    },
    readInsets: options.readChromeInsets ?? (() => NO_CANVAS_VIEWPORT_INSETS),
  });
}
