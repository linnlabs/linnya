import { watch, type Ref } from 'vue';
import type { CanvasCamera, CanvasElement } from '@plugin/canvas/shared';
import type { CanvasKernel } from '../kernel';
import type { CanvasViewportInsets } from '../kernel/navigation';
import { registerCanvasSaveParticipant } from '../features/canvasDocument';
import { createCanvasViewMemory, resolveCanvasOpeningCamera } from '../features/viewMemory';
import { createCanvasRestoreDraftParticipants } from './createCanvasRestoreDraftParticipants';
import { installCanvasDisplayProjection } from './installCanvasDisplayProjection';
import { installCanvasEditorProjection } from './installCanvasEditorProjection';
import { installCanvasHistoryRestore } from './installCanvasHistoryRestore';
import { installCanvasSelectionPruning } from './installCanvasSelectionPruning';
import { installCanvasSurfaceClipboard } from './installCanvasSurfaceClipboard';
import { installCanvasSurfaceDoubleClick } from './installCanvasSurfaceDoubleClick';

import type { CanvasSurfaceBindingsOptions } from './definitions/canvasSurfaceComposition';

function createCanvasOpeningCameraBinder(input: {
  readonly documentId: string;
  readonly camera: Readonly<Ref<CanvasCamera>>;
  readonly kernel: Pick<CanvasKernel, 'canvas' | 'setCamera' | 'readCamera'>;
  readonly setCamera: (value: CanvasCamera) => void;
  readonly readChromeInsets?: () => CanvasViewportInsets;
  readonly chromeReady?: Promise<void>;
}) {
  const remembered = createCanvasViewMemory(input.documentId).read();
  // 有保存视角的文档直接落位；首次打开且页面提供浮层就绪信号时，等命令条与底栏挂入 DOM 量到真实遮挡高度再定位。
  const waitForChrome = !remembered ? input.chromeReady : undefined;
  let userMovedCamera = false,
    applyingOpeningCamera = false;
  const stopCameraTrack = waitForChrome
    ? watch(
        input.camera,
        () => {
          if (!applyingOpeningCamera) userMovedCamera = true;
        },
        { flush: 'sync' }
      )
    : null;
  return {
    waitForChrome,
    isApplyingOpeningCamera: () => applyingOpeningCamera,
    beforeFirstElements(elements: readonly CanvasElement[]) {
      stopCameraTrack?.();
      if (userMovedCamera) return;
      const opening = resolveCanvasOpeningCamera(
        remembered,
        elements,
        { width: input.kernel.canvas.clientWidth, height: input.kernel.canvas.clientHeight },
        input.readChromeInsets?.()
      );
      if (!opening) return;
      applyingOpeningCamera = true;
      try {
        input.kernel.setCamera(opening);
        input.setCamera(input.kernel.readCamera());
      } finally {
        applyingOpeningCamera = false;
      }
    },
    dispose() {
      stopCameraTrack?.();
    },
  };
}

/** 安装 DOM、显示投影及 Host 订阅；返回各自清理句柄，保留关闭顺序。 */
export function installCanvasSurfaceBindings({
  options,
  ports,
  base,
  rendering,
  drafts,
  selection: commands,
}: CanvasSurfaceBindingsOptions) {
  const { session, editor, readonly, preferences, report, state, cards, selection } = base;
  const { camera, context } = state;
  const { kernel, refreshView, readAppearance } = rendering;
  const { editable, creation, setDirty, save } = drafts;
  const { connections, actions, select, createText } = commands;
  // immediate只读投影会同步清掉kernel预览并回发意图，必须在分发能力装配完后安装。
  const stopReadonly = commands.installReadonly();
  const stopSelectionPruning = installCanvasSelectionPruning({ session, selection, kernel });
  const projection = installCanvasEditorProjection({
    host: options.editorHost,
    editor,
    creation,
    editable,
    kernel,
    resizeFrame: () => {
      const preview = base.resizing.state.preview.value,
        [id] = selection.ids.value;
      return preview && id && selection.ids.value.length === 1 ? { id, rectangle: preview } : null;
    },
    camera,
    detailId: state.detailId,
    cards,
    setDirty,
    refresh: refreshView,
  });
  const openingCamera = createCanvasOpeningCameraBinder({
    documentId: options.documentId,
    camera,
    kernel,
    setCamera: state.setCamera,
    readChromeInsets: options.readChromeInsets,
    chromeReady: options.chromeReady,
  });
  const stopDisplayProjection = installCanvasDisplayProjection({
    host: options.host,
    session,
    kernel,
    raster: { refresh: refreshView },
    preferences,
    readAppearance,
    ports,
    report,
    refreshEditorInk: projection.refreshInk,
    beforeFirstElements: openingCamera.beforeFirstElements,
    waitForFirstElements: openingCamera.waitForChrome,
    viewportChanged: state.setViewport,
  });
  const stopDisplay = () => {
    openingCamera.dispose();
    stopDisplayProjection();
  };
  const stopDoubleClick = installCanvasSurfaceDoubleClick({
    host: options.host,
    kernel,
    readonly: () => readonly.value,
    create: async point => {
      await createText(point);
    },
    label: async id => {
      await connections.select(id);
      await connections.beginLabel();
    },
    report,
  });
  const clipboard = installCanvasSurfaceClipboard({
    host: options.host,
    kernel,
    session,
    ports,
    actions,
    canHandle: () => !editor.state.draft.value && !creation.state.draft.value,
    selection: () => selection.ids.value,
    contextPoint: () => context.value?.point,
    select,
    createText: async (point, text) => {
      await createText(point, text);
    },
    report,
  });
  const removeSave = registerCanvasSaveParticipant({ documentId: options.documentId, save });
  const draftParticipants = createCanvasRestoreDraftParticipants({
    editor,
    creation,
    connections,
    report,
  });
  const changedDraft = () => {
    setDirty();
    state.clearFailure();
  };
  const removeHistory = installCanvasHistoryRestore({
    documentId: options.documentId,
    session,
    subscribe: ports.subscribeRestored,
    participants: draftParticipants,
    changed: changedDraft,
    report,
  });
  return {
    stopReadonly,
    stopSelectionPruning,
    projection,
    stopDisplay,
    stopDoubleClick,
    clipboard,
    removeSave,
    draftParticipants,
    changedDraft,
    removeHistory,
    isApplyingOpeningCamera: openingCamera.isApplyingOpeningCamera,
  };
}
