<template>
  <section
    ref="surfaceRoot"
    class="linnya-canvas"
    :style="cardFrameStyle"
    @keydown="keydown"
    @keydown.capture="finishEditingKeydown"
    @focusout="recoverFocus"
  >
    <p :id="descriptionId" class="canvas-accessible-summary" role="status" aria-live="polite">
      {{ surface?.selectionDescription.value }}
    </p>
    <div ref="stage" class="canvas-stage" :style="stageGridStyle" />
    <div
      ref="editorHost"
      class="canvas-editor-overlay"
      :class="{ 'is-auto-height': surface?.editorAutoHeight.value }"
      :style="editorStyle"
      @compositionstart="surface?.setComposing(true)"
      @compositionend="surface?.setComposing(false)"
      @pointerdown.stop
    />
    <div ref="staging" class="canvas-raster-staging" aria-hidden="true" />
    <CanvasDocumentDetail
      v-if="detailCard && detailPort && detailProjectId"
      :key="`${detailCard.id}:${detailCard.data.documentId}`"
      :card="detailCard"
      :frame="surface?.resizePreview.value"
      :camera="camera"
      :project-id="detailProjectId"
      :port="detailPort"
      @close="dismissedDetail = detailCard.id"
    />
    <CanvasLockedCardReader
      v-if="lockedReaderCard && parts"
      :key="lockedReaderCard.id"
      :card="lockedReaderCard"
      :prepare-text="parts.content.prepareText"
      :camera="camera"
      @error="report"
      @visible="(id, shown) => surface?.setDetailVisible(id, shown)"
      @close="closeLockedReader"
    />
    <CanvasReviewMarkers
      v-if="review"
      :review="review"
      :markers="markers"
      :directions="edgeReviewHints"
      :readonly="readonly"
      :stage="stage"
      @reveal="revealReview"
    />
    <CanvasConnectionControls
      v-if="surface && !draft && !readonly"
      :editing="surface.connections"
      :card="
        camera.zoom >= 0.3 &&
        !surface.resizingCard.value &&
        !surface.draggingCards.value &&
        !surface.sections.state.draft.value &&
        selection.length <= 1
          ? (surface.hoveredCard.value ??
            (surface.selectedCards.value.length === 1
              ? (surface.selectedCards.value[0] ?? null)
              : null))
          : null
      "
      :camera="camera"
      :run="run"
      :menu-open="Boolean(surface.contextPoint.value)"
      @locate="surface.locateEndpoint($event)"
      @focus-canvas="surface?.focus()"
    />
    <CanvasSectionTitleEditor
      v-if="surface && !readonly"
      :editing="surface.sections"
      :camera="camera"
      :run="run"
      @focus-canvas="surface?.focus()"
    />
    <CanvasConnectionLabelPreview
      v-if="surface"
      :editing="surface.connections"
      :camera="camera"
      :viewport="viewport"
      @focus-canvas="surface.focus()"
    />
    <CanvasCommandBar
      v-if="surface"
      :readonly="readonly"
      :saving="saving"
      :unsaved="unsaved"
      :can-undo="surface.session.canUndo.value"
      :can-redo="surface.session.canRedo.value"
      @undo="run(() => surface?.undo('undo'))"
      @redo="run(() => surface?.undo('redo'))"
      @create-text="run(() => surface?.createText())"
      @add-document="run(() => creation?.showDocuments())"
      @add-image="imagePicker?.click()"
      @new-section="elementAction('new-section')"
      @search="search?.state.show()"
    >
      <template #layout>
        <CanvasLayoutControls
          v-if="surface.layout && !readonly"
          :layout="surface.layout"
          :on-arrange="surface.arrange"
          :run="run"
        />
      </template>
    </CanvasCommandBar>
    <CanvasSelectionBar
      v-if="
        surface &&
        selection.length &&
        !draft &&
        !lockedReaderCard &&
        !surface.sections.state.draft.value &&
        !surface.context.value &&
        !surface.resizingCard.value &&
        !surface.draggingCards.value &&
        surface.selectionStyle.value.display !== 'none'
      "
      :placement="surface.selectionStyle.value"
      :count="selection.length"
      :color="selectionSummary.color"
      :colors="colorMenuOptions"
      :more-actions="selectionSummary.moreActions"
      :arrange-actions="selectionSummary.arrangeActions"
      :readonly="readonly"
      :image="Boolean(selectionSummary.image)"
      :image-locked="Boolean(selectionSummary.image?.locked)"
      :document="Boolean(selectionSummary.document)"
      :locked-text="Boolean(selectionSummary.lockedText)"
      :colorable="selectionSummary.colorable"
      @converse="addToConversation"
      @edit="run(() => surface?.edit())"
      @edit-image="editImage"
      @duplicate="run(() => surface?.actions.duplicate())"
      @connect="run(() => surface?.connect())"
      @color="changeColor"
      @action="elementAction"
      @measure="surface?.measureSelectionBar($event)"
    />
    <!-- 改尺寸不画手柄：选中描边四边四角是不可见的拖动区，悬停时光标变为双向箭头；Shift 保持比例。 -->
    <div
      v-if="
        surface &&
        !readonly &&
        selection.length === 1 &&
        !draft &&
        !surface.selectedCards.value[0]?.locked
      "
      class="canvas-card-resize-frame"
      :style="surface.resizeFrameStyle.value"
      aria-hidden="true"
    >
      <span
        v-for="edge in CANVAS_RESIZE_EDGES"
        :key="edge"
        class="canvas-card-resize-zone"
        :data-edge="edge"
        @pointerdown.stop.prevent="surface.resizeStart($event, edge)"
      />
    </div>
    <CanvasContextMenu
      v-if="surface"
      :surface="surface"
      :stage="stage"
      :colorable="selectionSummary.colorable"
      :section-delete-mode="selectionSummary.sectionDeleteMode"
      :conversion="selectionSummary.conversion"
      @select="elementAction"
    />
    <CanvasSearchPanel v-if="search" :search="search" @close="surface?.focus()" />
    <CanvasDocumentPicker
      v-if="creation && !readonly"
      :creation="creation"
      @close="surface?.focus()"
    />
    <CanvasDocumentConversionPanel
      v-if="conversion && !readonly"
      :conversion="conversion"
      @submit="submitConversion"
      @close="surface?.focus()"
    />
    <CanvasDocumentDeleteConfirm
      v-if="conversion"
      :conversion="conversion"
      @confirm="run(() => conversion?.removeDocument())"
    />
    <input
      ref="imagePicker"
      class="canvas-file-input"
      type="file"
      accept="image/*"
      multiple
      :aria-label="t('canvas.view.pickImage')"
      @change="imageFiles"
    />
    <ImagePreviewModal
      :is-visible="Boolean(imagePreview)"
      :src="imagePreview?.dataUri"
      :alt="t('canvas.view.imageAlt')"
      @close="imagePreview = null"
    />
    <CanvasImageEditingControls v-if="imageEditing" :editor="imageEditing" />
    <CanvasTreeDropOverlay :hint="dropHint" :camera="camera" :stage="stage" />
    <div class="canvas-bottom-dock">
      <!-- 底边离屏提示放在底栏最上面：底栏随状态、小地图和审阅条换行向上长，提示跟着让开，不会被盖住或点到底栏按钮。 -->
      <CanvasReviewDirectionHint
        v-if="review && bottomReviewHint"
        :hint="bottomReviewHint"
        :review="review"
        @reveal="revealReview"
      />
      <CanvasStatusArea :items="statusItems">
        <CanvasWheelSuggestion v-if="wheelSuggestion" :suggestion="wheelSuggestion" />
      </CanvasStatusArea>
      <CanvasMinimap
        v-if="surface && stage && preferences.preferences.minimap"
        class="canvas-bottom-minimap"
        :elements="elements"
        :camera="camera"
        :host="stage"
        @pan="(dx, dy) => surface?.navigate({ kind: 'pan', dx, dy })"
        @locate="surface?.locate([$event])"
      />
      <div class="canvas-bottom-row">
        <CanvasAgentReviewBar
          v-if="review"
          :review="review"
          :readonly="readonly"
          :elements="elements"
          :document-titles="documentTitles"
          @locate="surface?.locate($event)"
          @reveal="revealReview"
        />
        <CanvasZoomControls
          v-if="surface"
          :zoom="camera.zoom"
          :can-go-back="surface.canGoBack.value"
          @zoom="surface.zoom($event)"
          @fit="surface.fit()"
          @back="surface.goBack()"
          @shortcuts="shortcutsVisible = true"
          :minimap="preferences.preferences.minimap"
          @minimap="toggleMinimap"
        />
      </div>
    </div>
    <CanvasShortcutPanel :visible="shortcutsVisible" @close="closeShortcuts" />
    <AlertDialog
      :visible="discardVisible"
      :title="t('canvas.view.discardTitle')"
      :message="t('canvas.view.discardMessage')"
      :confirm-text="t('canvas.view.discardConfirm')"
      :cancel-text="t('canvas.view.discardCancel')"
      :is-confirmation="true"
      :is-dangerous-action="true"
      :close-is-cancel="true"
      @confirm="confirmDiscard"
      @cancel="discardVisible = false"
      @close="discardVisible = false"
    />
  </section>
</template>
<script lang="ts">
export { prepareCanvasApplication } from '../kernel';
</script>

<script setup lang="ts">
import { canvasText as t, CanvasUserError, canvasUserMessage } from '../features/localization';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { DocumentImageAsset } from '@app/schemas';
import { ImagePreviewModal, AlertDialog } from '@linnya/renderer-ui';
import {
  getActiveFileSession,
  getCurrentWorkspaceProjectId,
} from '@plugin/renderer/workspaceRuntime';
import type { CanvasCardId, CanvasColor, CanvasPoint } from '@plugin/canvas/shared';
import { openCanvasPage, type CanvasPageParts } from '../orchestration/openCanvasPage';
import { createCanvasPageCommands } from '../orchestration/createCanvasPageCommands';
import { canvasStageGridStyle } from '../functions/canvasStageGridStyle';
import { canvasColorMenuOptions } from '../functions/canvasMenuActions';
import { canvasSelectionSummary } from '../functions/canvasSelectionSummary';
import { CanvasLockedCardReader } from '../features/cardEditing';
import { addCanvasSelectionReference } from '../features/conversationSelection';
import { createCanvasSelectionReferencePort } from '../adapters/createCanvasSelectionReferencePort';
import {
  projectCanvasReviewMarkers,
  CanvasAgentReviewBar,
  CanvasReviewMarkers,
  CanvasReviewDirectionHint,
  projectCanvasReviewDirections,
  type CanvasReviewTarget,
} from '../features/agentReview';
import {
  CanvasTreeDropOverlay,
  type CanvasTreeDropHint,
  CanvasDocumentPicker,
} from '../features/cardCreation';
import { CanvasImageEditingControls } from '../features/imageEditing';
import { CanvasSearchPanel } from '../features/canvasSearch';
import {
  CanvasDocumentConversionPanel,
  CanvasDocumentDeleteConfirm,
} from '../features/documentConversion';
import { CanvasConnectionControls, CanvasConnectionLabelPreview } from '../features/connections';
import { CanvasSectionTitleEditor } from '../features/sectionEditing';
import { CanvasLayoutControls } from '../features/layoutCommands';
import { CANVAS_RESIZE_EDGES } from '../features/cardResizing';
import {
  CanvasCommandBar,
  canvasChromeInsets,
  CanvasSelectionBar,
  CanvasStatusArea,
  CanvasZoomControls,
} from '../features/canvasChrome';
import { canvasStatusItems } from '../functions/canvasStatusItems';
import { CanvasWheelSuggestion, useCanvasPreferencesStore } from '../features/materialSetting';
import { CANVAS_CARD_CORNER_RADIUS, CANVAS_CARD_PAPER_INSET } from '../kernel/cardFrame';
import CanvasContextMenu from './CanvasContextMenu.vue';
import { CanvasShortcutPanel, readCanvasPageShortcut } from '../features/accessibility';
import { CanvasMinimap } from '../features/minimap';
import { CanvasDocumentDetail, canvasDocumentDetailTarget } from '../features/documentDetail';

const surfaceRoot = ref<HTMLElement | null>(null),
  stage = ref<HTMLElement | null>(null),
  editorHost = ref<HTMLElement | null>(null),
  staging = ref<HTMLElement | null>(null),
  imagePicker = ref<HTMLInputElement | null>(null);
// 页面装配就绪后的各能力；模板与动作只读这些引用，装配与关闭顺序在 openCanvasPage。
const parts = shallowRef<CanvasPageParts | null>(null);
const surface = computed(() => parts.value?.surface ?? null),
  review = computed(() => parts.value?.review ?? null),
  creation = computed(() => parts.value?.creation ?? null),
  imageEditing = computed(() => parts.value?.imageEditing ?? null),
  search = computed(() => parts.value?.search ?? null),
  conversion = computed(() => parts.value?.conversion ?? null),
  wheelSuggestion = computed(() => parts.value?.wheelSuggestion ?? null),
  detailPort = computed(() => parts.value?.detailPort ?? null),
  detailProjectId = computed(() => parts.value?.detailProjectId ?? null);
const imagePreview = shallowRef<DocumentImageAsset | null>(null),
  failure = shallowRef<string | null>(null);
const dismissedDetail = shallowRef<CanvasCardId | null>(null),
  lockedReaderId = shallowRef<CanvasCardId | null>(null);
const descriptionId = `canvas-description-${crypto.randomUUID()}`,
  discardVisible = ref(false);
let page: ReturnType<typeof openCanvasPage> | null = null;
const camera = computed(() => surface.value?.camera.value ?? { x: 0, y: 0, zoom: 1 });
const viewport = computed(() => surface.value?.viewport.value ?? { width: 0, height: 0 });
const elements = computed(() => surface.value?.session.state.snapshot.value?.elements ?? []);
const documentTitles = computed(
  () => parts.value?.content.documentTitles() ?? new Map<string, string>()
);
const selection = computed(() => surface.value?.selection.ids.value ?? []);
const readonly = computed(() => surface.value?.readonly.value ?? true);
const draft = computed(() => surface.value?.editingDraft.value);
const detailCard = computed(() =>
  canvasDocumentDetailTarget({
    cards: surface.value?.selectedCards.value ?? [],
    zoom: camera.value.zoom,
    editing: Boolean(draft.value),
    projectId: detailProjectId.value,
    dismissed: dismissedDetail.value,
  })
);
const lockedReaderCard = computed(() => {
  const id = lockedReaderId.value;
  if (!id || draft.value) return null;
  const card = elements.value.find(element => element.id === id);
  return card?.type === 'text' && card.locked ? card : null;
});
const closeLockedReader = () => {
  lockedReaderId.value = null;
  surface.value?.focus();
};
watch(
  () => selection.value.join(','),
  () => {
    dismissedDetail.value = null;
    if (lockedReaderId.value && !selection.value.includes(lockedReaderId.value))
      lockedReaderId.value = null;
  }
);
const saving = computed(() =>
  Boolean(
    surface.value?.editor.state.saving.value ||
      surface.value?.creation.state.saving.value ||
      surface.value?.session.mutationPending.value
  )
);
// 有草稿而保存出错时，命令条显示“尚有未保存的修改”；具体原因与处理按钮仍在底部状态区。
const unsaved = computed(() => Boolean(surface.value?.hasDraft.value && shownError.value));
const editorStyle = computed(() => surface.value?.editorStyle.value ?? { display: 'none' });
// 编辑器与文档详情叠在卡片上，纸面内缩与圆角取画布卡片同一规则；描边由画布绘制。
const preferences = useCanvasPreferencesStore();
const cardFrameStyle = computed(() => ({
  '--canvas-card-radius': `${CANVAS_CARD_CORNER_RADIUS[preferences.preferences.material]}px`,
  '--canvas-card-inset': `${CANVAS_CARD_PAPER_INSET}px`,
  // 空白卡片编辑时的占位提示由样式画出，文字按当前语言从这里给。
  '--canvas-empty-card-hint': JSON.stringify(t('canvas.card.emptyHint')),
}));
const stageGridStyle = computed(() =>
  canvasStageGridStyle(camera.value, preferences.preferences.grid)
);
const markers = computed(() =>
  review.value
    ? projectCanvasReviewMarkers({
        groups: review.value.state.groups.value,
        elements: surface.value?.displayElements.value ?? elements.value,
        camera: camera.value,
        activeId: review.value.state.activeGroupId.value,
        documentTitles: documentTitles.value,
      })
    : []
);
const reviewHints = computed(() => projectCanvasReviewDirections(markers.value, viewport.value));
const edgeReviewHints = computed(() =>
  reviewHints.value.filter(hint => hint.direction !== 'bottom')
);
const bottomReviewHint = computed(
  () => reviewHints.value.find(hint => hint.direction === 'bottom') ?? null
);
const shownError = computed(
  () =>
    failure.value ??
    surface.value?.creation.state.error.value ??
    surface.value?.editor.state.error.value ??
    surface.value?.session.state.error.value ??
    surface.value?.error.value
);
const colorMenuOptions = computed(() => canvasColorMenuOptions());
const selectionSummary = computed(() =>
  canvasSelectionSummary(surface.value?.selectedCards.value ?? [])
);
// 适应视图、定位与显露要躲开浮在舞台上的命令条与底栏；两者高度随按钮换行、状态提示与审阅条变化，用时现量。
// 首次打开时先等命令条与底栏挂入 DOM 再通过 chromeReady 放行首帧定位，确保一次量到真实遮挡高度。
function readChromeInsets(stageElement: HTMLElement) {
  const box = (selector: string) =>
    surfaceRoot.value?.querySelector(selector)?.getBoundingClientRect() ?? null;
  return canvasChromeInsets({
    stage: stageElement.getBoundingClientRect(),
    top: box('.canvas-command-dock'),
    bottom: box('.canvas-bottom-dock'),
  });
}
const statusItems = computed(() =>
  canvasStatusItems({
    surface: surface.value,
    error: shownError.value ?? null,
    saving: saving.value,
    run,
    discard: () => {
      discardVisible.value = true;
    },
    conversion: conversion.value,
  })
);
const report = (error: unknown) => {
  failure.value = canvasUserMessage(error);
};
const clearFailure = () => {
  failure.value = null;
  surface.value?.clearFailure();
};
const run = async (action: () => Promise<unknown> | undefined) => {
  clearFailure();
  try {
    await action();
  } catch (error) {
    report(error);
  }
  // 工具条、菜单的动作做完时菜单已卸载，焦点会掉到 body，Enter 编辑等画布快捷键随之失效。
  // 只在焦点确实丢了时还给画布，不抢动作自己打开的编辑器、选择器输入框。
  // 先等这次动作引起的界面更新：确认框关闭时焦点回到状态区按钮，动作改了状态后按钮才在下一拍卸载。
  await nextTick();
  if (document.activeElement === document.body) surface.value?.focus();
};
const editImage = () =>
  run(async () => {
    const card = selectionSummary.value.image;
    if (card) {
      await imageEditing.value?.open(card.id);
      if (imageEditing.value?.state.draft.value?.asset) page?.markViewed(card.id);
    }
  });
const revealReview = (target: CanvasReviewTarget) =>
  run(() =>
    surface.value?.focusRectangle(target.bounds, target.kind === 'deleted' ? [] : [target.id])
  );
const confirmDiscard = () => {
  discardVisible.value = false;
  void run(async () => {
    surface.value?.discardDraft();
  });
};
const changeColor = (value: CanvasColor) => run(() => surface.value?.color(value));
let imagePoint: CanvasPoint | undefined;
const menuCommand = createCanvasPageCommands({
  readSurface: () => surface.value,
  addToConversation: () => addToConversation(),
  showDocuments: async point => {
    await creation.value?.showDocuments(point);
  },
  pickImages: point => {
    imagePoint = point;
    imagePicker.value?.click();
  },
  saveAsDocument: async card => {
    await conversion.value?.open(card);
  },
});
const elementAction = (value: string | number | boolean) => run(() => menuCommand(value));
// 保存成功时面板随输入框一起卸载，焦点会掉到页面上；还给画布，撤销等快捷键接着能用。
const submitConversion = async () => {
  await run(() => conversion.value?.submit());
  if (conversion.value?.state.cardId.value === null) surface.value?.focus();
};
const imageFiles = (event: Event) => {
  if (event.target instanceof HTMLInputElement) {
    const files = Array.from(event.target.files ?? []),
      point = imagePoint;
    imagePoint = undefined;
    event.target.value = '';
    void run(() => creation.value?.importFiles(files, point));
  }
};
const addToConversation = () =>
  run(async () => {
    const current = surface.value,
      projectId = getCurrentWorkspaceProjectId(),
      documentId = current?.session.state.snapshot.value?.documentId;
    if (!current || !projectId || !documentId)
      throw new CanvasUserError(t('canvas.error.projectInaccessible'));
    await addCanvasSelectionReference(
      { documentId, projectId, elementIds: current.selection.ids.value },
      createCanvasSelectionReferencePort()
    );
  });
/** 正文编辑里的 ⌘/Ctrl+Enter 结束编辑。编辑器自己会把这组键当成换行，所以在捕获阶段先接走。 */
const finishEditingKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
  if (!(event.target instanceof HTMLElement && event.target.closest('.canvas-editor-overlay')))
    return;
  event.stopPropagation();
  surface.value?.keydown(event);
};
/**
 * 画布里拿着焦点的按钮（状态区、审阅条、浮条）在动作进行中被禁用或随结果卸载时，焦点会掉到 body，
 * 撤销、删除等画布快捷键随之失效。只在按钮确实拿不住焦点、焦点也没去别处时还给画布：
 * 用户点到画布外、切走窗口都不改；整个画布页卸载时不处理。挂到 body 上的菜单不经过这里，由 run() 收尾。
 */
const recoverFocus = (event: FocusEvent) => {
  const target = event.target,
    page = event.currentTarget;
  if (event.relatedTarget || !(target instanceof Element) || !(page instanceof Element)) return;
  void nextTick(() => {
    const lost = !target.isConnected || target.matches(':disabled');
    if (lost && page.isConnected && document.activeElement === document.body)
      surface.value?.focus();
  });
};
const shortcutsVisible = ref(false);
const dropHint = shallowRef<CanvasTreeDropHint | null>(null);
const toggleMinimap = () =>
  preferences.replace({ ...preferences.preferences, minimap: !preferences.preferences.minimap });
const closeShortcuts = () => {
  shortcutsVisible.value = false;
  surface.value?.focus();
};
const keydown = (event: KeyboardEvent) => {
  if (!event.isComposing && event.key === 'Escape' && lockedReaderId.value) {
    event.preventDefault();
    closeLockedReader();
    return;
  }
  if (!event.isComposing && event.key === 'Escape' && surface.value?.layout?.state.busy.value) {
    event.preventDefault();
    void run(() => surface.value?.layout?.cancel());
    return;
  }
  const pageShortcut = readCanvasPageShortcut(event, Boolean(draft.value));
  if (!pageShortcut) {
    surface.value?.keydown(event);
    return;
  }
  event.preventDefault();
  if (pageShortcut === 'search') search.value?.state.show();
  else if (pageShortcut === 'converse') void addToConversation();
  else shortcutsVisible.value = true;
};
let finishChromeReady: (() => void) | null = null;
onMounted(async () => {
  const session = getActiveFileSession(),
    host = stage.value,
    editorElement = editorHost.value,
    rasterHost = staging.value;
  if (!session || !host || !editorElement || !rasterHost) {
    failure.value = t('canvas.error.noDocumentToOpen');
    return;
  }
  const chromeReady = new Promise<void>(resolve => {
    finishChromeReady = () => {
      finishChromeReady = null;
      resolve();
    };
  });
  try {
    page = openCanvasPage(
      session.documentId,
      {
        surface: surfaceRoot.value ?? undefined,
        stage: host,
        editor: editorElement,
        staging: rasterHost,
        descriptionId,
        readChromeInsets: () => readChromeInsets(host),
        chromeReady,
      },
      {
        run,
        report,
        clearFailure,
        showImage: asset => (imagePreview.value = asset),
        openLockedText: id => (lockedReaderId.value = id),
        dropHint: value => (dropHint.value = value),
      }
    );
    const opened = await page.ready;
    if (!opened) return;
    parts.value = opened;
    try {
      await opened.review.refresh();
    } finally {
      await nextTick();
      finishChromeReady?.();
    }
  } catch (error) {
    finishChromeReady?.();
    report(error);
  }
});
onBeforeUnmount(() => {
  finishChromeReady?.();
  page?.dispose();
});
</script>
