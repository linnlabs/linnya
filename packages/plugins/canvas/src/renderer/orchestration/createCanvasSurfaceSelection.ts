import { type CanvasCardId } from '@plugin/canvas/shared';
import { createCanvasConnectionEditing } from '../features/connections';
import { createCanvasElementActions } from '../features/elementEditing';
import { createCanvasSectionEditing } from '../features/sectionEditing';
import { createCanvasCardTags } from '../features/cardTags';
import { createCanvasCardOpening } from './createCanvasCardOpening';
import { installCanvasReadonlyProjection } from './installCanvasReadonlyProjection';
import {
  createCanvasSelectionSwitch,
  settleCanvasEditing,
  writeCanvasSelection,
} from './createCanvasSelectionSwitch';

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
  const settleEditing = (next?: readonly CanvasCardId[]) =>
    settleCanvasEditing({ finish, connections, sections }, next);
  const trySelect = createCanvasSelectionSwitch({
    state,
    selection,
    kernel,
    cancelOpening: opening.cancel,
    settle: settleEditing,
    clearEdgeSelection: () => connections.select(null),
  });
  const select = async (ids: readonly CanvasCardId[], additive = false) => {
    await trySelect(ids, additive);
  };
  const connections = createCanvasConnectionEditing(session, kernel, {
    finishText: finish,
    createText: async (point, from) => {
      await createText(point, '', from);
    },
    clearCards: () => writeCanvasSelection({ selection, kernel }, []),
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
