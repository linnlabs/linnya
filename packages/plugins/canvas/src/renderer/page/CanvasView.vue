<template>
  <section
    class="linnya-canvas"
    :style="cardFrameStyle"
    @keydown="keydown"
    @keydown.capture="finishEditingKeydown"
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
      v-if="lockedReaderCard"
      :key="lockedReaderCard.id"
      :card="lockedReaderCard"
      :camera="camera"
      @visible="(id, shown) => surface?.setDetailVisible(id, shown)"
      @close="closeLockedReader"
    />
    <CanvasReviewMarkers
      v-if="review"
      :review="review"
      :markers="markers"
      :viewport="viewport"
      :readonly="readonly"
      @reveal="revealReview"
    />
    <CanvasConnectionControls
      v-if="surface && !draft && !readonly"
      :editing="surface.connections"
      :card="
        camera.zoom >= 0.3 &&
        !surface.resizingCard.value &&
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
        surface.selectionStyle.value.display !== 'none'
      "
      :placement="surface.selectionStyle.value"
      :count="selection.length"
      :color="selectedColor"
      :colors="colorMenuOptions"
      :more-actions="moreActions"
      :readonly="readonly"
      :image="Boolean(selectedImage)"
      :image-locked="Boolean(selectedImage?.locked)"
      :document="Boolean(selectedDocument)"
      :locked-text="Boolean(selectedLockedText)"
      :colorable="colorable"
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
      :colorable="colorable"
      :section-delete-mode="sectionDeleteMode"
      @select="elementAction"
    />
    <CanvasSearchPanel v-if="search" :search="search" @close="surface?.focus()" />
    <CanvasDocumentPicker
      v-if="creation && !readonly"
      :creation="creation"
      @close="surface?.focus()"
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
    <div v-if="dropGhostStyle" class="canvas-drop-ghost" :style="dropGhostStyle">
      <span>{{ t('canvas.input.drop.ghost') }}</span>
    </div>
    <div
      v-if="dropHint?.kind === 'folder'"
      class="canvas-drop-refusal"
      :style="{ left: `${dropHint.point.x + 14}px`, top: `${dropHint.point.y + 18}px` }"
      role="status"
    >
      {{ t('canvas.input.drop.folder') }}
    </div>
    <div class="canvas-bottom-dock">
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
<script setup lang="ts">
import { canvasText as t, CanvasUserError, canvasUserMessage } from '../features/localization';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { DocumentImageAsset } from '@app/schemas';
import { ImagePreviewModal, AlertDialog } from '@linnya/renderer-ui';
import {
  getActiveFileSession,
  markActiveFileDirty,
  getCurrentWorkspaceProjectId,
} from '@plugin/renderer/workspaceRuntime';
import { createEmbeddedMarkdownEditor } from '@plugin/renderer/embeddedMarkdownEditor';
import type { CanvasCardId, CanvasColor, CanvasPoint } from '@plugin/canvas/shared';
import { mountDocumentPreview } from '@plugin/renderer/documentPreview';
import { createCanvasSurface } from '../orchestration/createCanvasSurface';
import { createCanvasPageCommands } from '../orchestration/createCanvasPageCommands';
import { canvasStageGridStyle } from '../functions/canvasStageGridStyle';
import {
  canvasCardMenuActions,
  canvasColorMenuOptions,
  type CanvasSectionDeleteMode,
} from '../functions/canvasMenuActions';
import { CanvasLockedCardReader } from '../features/cardEditing';
import {
  addCanvasSelectionReference,
  registerCanvasReferenceFocus,
} from '../features/conversationSelection';
import { createCanvasSelectionReferencePort } from '../adapters/createCanvasSelectionReferencePort';
import { readCanvasClipboard } from '../adapters/readCanvasSelectionContext';
import { createCanvasDocumentPort } from '../adapters/createCanvasDocumentPort';
import { subscribeCanvasRestored } from '../adapters/subscribeCanvasRestored';
import { createCanvasAgentReviewPort } from '../adapters/createCanvasAgentReviewPort';
import { createCanvasCardMediaPort } from '../adapters/createCanvasCardMediaPort';
import { openCanvasRasterMemory } from '../adapters/createCanvasRasterMemoryStorage';
import { createCanvasCardCreationPort } from '../adapters/createCanvasCardCreationPort';
import {
  createCanvasAgentReview,
  projectCanvasReviewMarkers,
  CanvasAgentReviewBar,
  CanvasReviewMarkers,
  type CanvasReviewTarget,
} from '../features/agentReview';
import { createCanvasCardContent, type CanvasCardContent } from '../features/cardMedia';
import { canvasCardContentPorts } from '../orchestration/canvasCardContentPorts';
import {
  createCanvasCardCreation,
  installCanvasMediaInput,
  canvasDropGhostStyle,
  type CanvasTreeDropHint,
  CanvasDocumentPicker,
} from '../features/cardCreation';
import { createCanvasImageEditing, CanvasImageEditingControls } from '../features/imageEditing';
import { createCanvasSearch, CanvasSearchPanel } from '../features/canvasSearch';
import { CanvasConnectionControls, CanvasConnectionLabelPreview } from '../features/connections';
import { CanvasSectionTitleEditor } from '../features/sectionEditing';
import { CanvasLayoutControls } from '../features/layoutCommands';
import { CANVAS_RESIZE_EDGES } from '../features/cardResizing';
import {
  CanvasCommandBar,
  CanvasSelectionBar,
  CanvasStatusArea,
  CanvasZoomControls,
} from '../features/canvasChrome';
import { canvasStatusItems } from '../functions/canvasStatusItems';
import {
  CanvasWheelSuggestion,
  installCanvasWheelSuggestion,
  useCanvasPreferencesStore,
} from '../features/materialSetting';
import { CANVAS_CARD_CORNER_RADIUS, CANVAS_CARD_PAPER_INSET } from '../kernel/cardFrame';
import { createCanvasArrangementPort } from '../adapters/createCanvasArrangementPort';
import CanvasContextMenu from './CanvasContextMenu.vue';
import { CanvasShortcutPanel, readCanvasPageShortcut } from '../features/accessibility';
import { CanvasMinimap } from '../features/minimap';
import { readCanvasTags } from '../adapters/readCanvasTags';
import {
  CanvasDocumentDetail,
  canvasDocumentDetailTarget,
  type CanvasDocumentDetailPort,
} from '../features/documentDetail';

const stage = ref<HTMLElement | null>(null),
  editorHost = ref<HTMLElement | null>(null),
  staging = ref<HTMLElement | null>(null),
  imagePicker = ref<HTMLInputElement | null>(null);
const surface = shallowRef<Awaited<ReturnType<typeof createCanvasSurface>> | null>(null);
const review = shallowRef<ReturnType<typeof createCanvasAgentReview> | null>(null);
const creation = shallowRef<ReturnType<typeof createCanvasCardCreation> | null>(null);
const imageEditing = shallowRef<ReturnType<typeof createCanvasImageEditing> | null>(null);
const search = shallowRef<ReturnType<typeof createCanvasSearch> | null>(null);
const wheelSuggestion = shallowRef<ReturnType<typeof installCanvasWheelSuggestion> | null>(null);
const imagePreview = shallowRef<DocumentImageAsset | null>(null),
  failure = shallowRef<string | null>(null);
const detailPort = shallowRef<CanvasDocumentDetailPort | null>(null),
  detailProjectId = shallowRef<string | null>(null),
  dismissedDetail = shallowRef<CanvasCardId | null>(null),
  lockedReaderId = shallowRef<CanvasCardId | null>(null);
const descriptionId = `canvas-description-${crypto.randomUUID()}`,
  discardVisible = ref(false);
let destroyed = false,
  content: CanvasCardContent | null = null,
  removeMediaInput: (() => void) | null = null,
  removeReferenceFocus: (() => void) | null = null;
const camera = computed(() => surface.value?.camera.value ?? { x: 0, y: 0, zoom: 1 });
const viewport = computed(() => surface.value?.viewport.value ?? { width: 0, height: 0 });
const elements = computed(() => surface.value?.session.state.snapshot.value?.elements ?? []);
const documentTitles = computed(() =>
  review.value
    ? (content?.documentTitles() ?? new Map<string, string>())
    : new Map<string, string>()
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
        elements: elements.value,
        camera: camera.value,
        activeId: review.value.state.activeGroupId.value,
        documentTitles: documentTitles.value,
      })
    : []
);
const shownError = computed(
  () =>
    failure.value ??
    surface.value?.creation.state.error.value ??
    surface.value?.editor.state.error.value ??
    surface.value?.session.state.error.value ??
    surface.value?.error.value
);
const colorable = computed(() =>
  (surface.value?.selectedCards.value ?? []).some(card => card.type !== 'image')
);
const colorMenuOptions = computed(() => canvasColorMenuOptions());
const selectedColor = computed(() => surface.value?.selectedCards.value[0]?.color ?? 'white');
const selectedImage = computed(() => {
  const selected = surface.value?.selectedCards.value;
  return selected?.length === 1 && selected[0]?.type === 'image' ? selected[0] : null;
});
const selectedDocument = computed(() => {
  const selected = surface.value?.selectedCards.value;
  return selected?.length === 1 && selected[0]?.type === 'document' ? selected[0] : null;
});
const selectedLockedText = computed(() => {
  const selected = surface.value?.selectedCards.value;
  return selected?.length === 1 && selected[0]?.type === 'text' && selected[0].locked
    ? selected[0]
    : null;
});
const sectionDeleteMode = computed<CanvasSectionDeleteMode>(() => {
  const selected = surface.value?.selectedCards.value ?? [];
  if (!selected.some(card => card.type === 'section')) return 'none';
  return selected.every(card => card.type === 'section') ? 'only-sections' : 'includes-section';
});
const moreActions = computed(() => {
  const selected = surface.value?.selectedCards.value ?? [];
  return canvasCardMenuActions(
    selected.length > 0 && selected.every(card => card.locked),
    sectionDeleteMode.value
  );
});
const statusItems = computed(() =>
  canvasStatusItems({
    surface: surface.value,
    error: shownError.value ?? null,
    saving: saving.value,
    run,
    discard: () => {
      discardVisible.value = true;
    },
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
  if (document.activeElement === document.body) surface.value?.focus();
};
const markCardViewed = (id: CanvasCardId) => {
  void review.value?.review(id);
};
const editImage = () =>
  run(async () => {
    const card = selectedImage.value;
    if (card) {
      await imageEditing.value?.open(card.id);
      if (imageEditing.value?.state.draft.value?.asset) markCardViewed(card.id);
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
});
const elementAction = (value: string | number | boolean) => run(() => menuCommand(value));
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
const shortcutsVisible = ref(false);
const dropHint = shallowRef<CanvasTreeDropHint | null>(null);
const dropGhostStyle = computed(() => canvasDropGhostStyle(dropHint.value, camera.value));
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
onMounted(async () => {
  const session = getActiveFileSession(),
    host = stage.value,
    editorElement = editorHost.value,
    rasterHost = staging.value;
  if (!session || !host || !editorElement || !rasterHost) {
    failure.value = t('canvas.error.noDocumentToOpen');
    return;
  }
  try {
    const mediaPort = createCanvasCardMediaPort(),
      cardContent = createCanvasCardContent(session.documentId, mediaPort),
      // 画布内容还在读取时就开始读上次记住的卡面，卡片一出现就能先画上。
      rasterMemory = openCanvasRasterMemory(session.documentId, cardContent.prepareReferences);
    content = cardContent;
    await rasterMemory.ready;
    const result = await createCanvasSurface(
      {
        host,
        editorHost: editorElement,
        stagingHost: rasterHost,
        documentId: session.documentId,
        descriptionId,
      },
      {
        document: createCanvasDocumentPort(),
        subscribeRestored: subscribeCanvasRestored,
        arrangement: createCanvasArrangementPort(),
        createEditor: createEmbeddedMarkdownEditor,
        ...canvasCardContentPorts(cardContent),
        rasterMemory,
        readTags: readCanvasTags,
        prepareClipboard: ids => readCanvasClipboard(session.documentId, ids),
        pasteImages: async (files, point) => {
          if (!creation.value) throw new CanvasUserError(t('canvas.input.surface.imageNotReady'));
          await creation.value.importFiles(files, point);
        },
        openCard: async card => {
          if (card.type === 'image') {
            imagePreview.value = await mediaPort.readImage(session.documentId, card.data.assetId);
            markCardViewed(card.id);
          } else await cardContent.open(card, markCardViewed);
        },
        openLockedText: card => {
          lockedReaderId.value = card.id;
        },
        cardOpened: markCardViewed,
        markDirty: dirty => {
          if (getActiveFileSession()?.documentId === session.documentId) markActiveFileDirty(dirty);
        },
      }
    );
    if (destroyed) {
      result.destroy();
      cardContent.dispose();
      return;
    }
    removeReferenceFocus = registerCanvasReferenceFocus(session.documentId, async ids => {
      await result.select(ids);
      result.fit(true);
    });
    surface.value = result;
    review.value = createCanvasAgentReview(result.session, createCanvasAgentReviewPort(), {
      beforeMutation: result.prepareMutation,
    });
    detailProjectId.value = mediaPort.projectId();
    detailPort.value = {
      mount: mountDocumentPreview,
      prepare: result.prepareDetail,
      visible: result.setDetailVisible,
      navigate: result.navigate,
      focus: result.focus,
      // 与 kernel 的卡身双击/右键同一规则：只读画布不响应。
      open: card =>
        result.readonly.value
          ? Promise.resolve()
          : run(() => cardContent.open(card, markCardViewed)),
      context: (id, client) => result.openContext(id, client),
    };
    wheelSuggestion.value = installCanvasWheelSuggestion(host);
    creation.value = createCanvasCardCreation(
      result.session,
      createCanvasCardCreationPort(),
      size => result.placeInView(size),
      result.select
    );
    imageEditing.value = createCanvasImageEditing(result.session, {
      readImage: mediaPort.readImage,
      prepare: creation.value.prepare,
    });
    const searchContext = () => ({
      documentTitles: cardContent.documentTitles(),
      tags: result.tags.state.names.value,
    });
    search.value = createCanvasSearch(result.session, searchContext, ids => {
      void run(() => result.focusElements(ids));
    });
    removeMediaInput = installCanvasMediaInput({
      stage: host,
      editor: editorElement,
      creation: creation.value,
      content: cardContent,
      captureInsertion: result.captureInsertion,
      worldPoint: result.worldPoint,
      canWrite: () => !result.readonly.value,
      report,
      clearFailure,
      hint: value => (dropHint.value = value),
    });
    await review.value.refresh();
  } catch (error) {
    report(error);
  }
});
onBeforeUnmount(() => {
  destroyed = true;
  wheelSuggestion.value?.dispose();
  removeReferenceFocus?.();
  removeMediaInput?.();
  imageEditing.value?.dispose();
  creation.value?.dispose();
  review.value?.dispose();
  surface.value?.destroy();
  content?.dispose();
});
</script>
