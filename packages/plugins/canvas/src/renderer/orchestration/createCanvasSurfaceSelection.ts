import { type CanvasCardId } from '@plugin/canvas/shared';
import { createCanvasConnectionEditing } from '../features/connections';
import { createCanvasElementActions } from '../features/elementEditing';
import { createCanvasSectionEditing } from '../features/sectionEditing';
import { createCanvasCardTags } from '../features/cardTags';
import { mergeCanvasSelection } from '../features/selection';
import { createCanvasCardOpening } from './createCanvasCardOpening';
import { installCanvasReadonlyProjection } from './installCanvasReadonlyProjection';

import { createCanvasSurfaceCreation } from './createCanvasSurfaceCreation';
import { canvasSelectionOutlineCenter } from '../kernel/cardFrame';
import type { CanvasSurfaceSelectionOptions } from './definitions/canvasSurfaceComposition';

/** 卡片切换、打开和连线编辑的协作边界；切换前统一完成当前草稿。 */
export function createCanvasSurfaceSelection({
  options,
  ports,
  base,
  rendering,
  drafts,
  readViewport,
}: CanvasSurfaceSelectionOptions) {
  const { session, layout, editor, selection, readonly, report, resizing, dragging, state, cards } =
    base;
  const { kernel, raster, refreshView } = rendering;
  const { editable, finish } = drafts;
  const opening = createCanvasCardOpening({
    kernel,
    readCard: id => cards().find(card => card.id === id),
    finish,
    cameraChanged: () => {
      state.setCamera(kernel.readCamera());
      refreshView();
    },
    prepare: id => raster.prepareEditing(id),
    openText: (id, signal) => editor.open(id, undefined, signal),
    openLockedText: ports.openLockedText,
    openMedia: card => ports.openCard?.(card),
    openSection: id => sections.begin(id),
    opened: ports.cardOpened,
    // 不写进 renderNotice：那里是 GPU 状态的常驻提示，没有时机清除；这条只属于这次编辑。
    prepared: (id, outcome) => state.setPreviewUnavailable(outcome === 'unavailable' ? id : null),
  });
  /**
   * 换选区、新建卡片或改动画布之前，正在编辑的东西走同一个收尾：文字卡正文、连线标签、分区标题。
   * 换选区后仍只选着正在改标题的那个分区时（双击它进入改名、或在它上面再点一下）标题继续编辑；
   * 否则先保存标题，比如编辑标题时拖进一张图片，新图片选中后标题框要收起。
   */
  async function settleEditing(next?: readonly CanvasCardId[]) {
    if (!(await finish()) || !(await connections.saveLabel())) return false;
    const titled = sections.state.draft.value?.id;
    if (titled && !(next?.length === 1 && next[0] === titled)) await sections.save();
    return true;
  }
  async function trySelect(ids: readonly CanvasCardId[], additive = false) {
    opening.cancel();
    // 先换到新选区再收尾草稿：草稿一结束，编辑中的卡会按“仍被选中”露出浮条与连线点，
    // 等保存回来才清掉，看起来就是先闪一下选中。收尾失败时恢复原选区，草稿仍在。
    const previous = selection.ids.value;
    const apply = (next: readonly CanvasCardId[]) => {
      if (state.hoveredId.value && next.length === 1 && state.hoveredId.value !== next[0]) {
        state.setHovered(null);
        kernel.setHoveredCard(null);
      }
      selection.select(next);
      kernel.setSelection(next);
    };
    const next = mergeCanvasSelection(previous, ids, additive);
    apply(next);
    if (!(await settleEditing(next))) {
      apply(previous);
      return false;
    }
    if (ids.length || !additive) await connections.select(null);
    return true;
  }
  const select = async (ids: readonly CanvasCardId[], additive = false) => {
    await trySelect(ids, additive);
  };
  const connections = createCanvasConnectionEditing(session, kernel, {
    finishText: finish,
    createText: async (point, from) => {
      await createText(point, '', from);
    },
    clearCards: () => {
      selection.select([]);
      kernel.setSelection([]);
    },
    report,
    readDisplayVersion: () => state.displayVersion.value,
    readAnchorInset: zoom =>
      canvasSelectionOutlineCenter(base.readAppearance().material, zoom) - 10 / zoom,
  });
  const actions = createCanvasElementActions(session, { read: () => selection.ids.value, select });
  const sections = createCanvasSectionEditing({
    session,
    select,
    readDark: () => base.readAppearance().dark,
  });
  const tags = createCanvasCardTags({
    session,
    read: ports.readTags,
    selection: () => selection.ids.value,
    installed: names => kernel.setTagNames(names),
    menuOpened: () => Boolean(state.context.value),
    report,
  });
  const { createText, createTree, placeInView } = createCanvasSurfaceCreation({
    options,
    base,
    rendering,
    drafts,
    opening,
    connections,
    settleEditing: () => settleEditing(),
    readViewport,
  });
  // 构造能力不启动immediate订阅；组合根完成意图分发后再显式安装。
  function installReadonly() {
    return installCanvasReadonlyProjection({
      readonly,
      editable,
      clearPreview: () => kernel.clearDragPreview(),
      cancelResize: resizing.dispose,
      suspendEditor: editor.suspend,
      suspendConnections: connections.suspend,
      cancelDrag: dragging.cancel,
      cancelLayout: async () => {
        await layout?.cancel();
      },
      report,
    });
  }
  return {
    opening,
    connections,
    settleEditing: () => settleEditing(),
    sections,
    tags,
    trySelect,
    select,
    installReadonly,
    actions,
    createText,
    createTree,
    placeInView,
  };
}
