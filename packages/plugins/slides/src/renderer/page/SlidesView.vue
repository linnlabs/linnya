<template>
  <div class="slides-view">
    <SlidesStatusState
      v-if="!hasOpenDeck"
      :title="slidesPreviewMessage('slides.preview.empty.noDocumentTitle')"
      :description="slidesPreviewMessage('slides.preview.empty.noDocumentDescription')"
    />
    <DeckViewer
      v-else
      :source-edit-busy="sourceEditBusy"
      @source-edit-submit="emit('sourceEditSubmit', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import { useSlidesDocumentRuntime } from '../features/documentRuntime';
import { watch } from 'vue';
import { useLocalization } from '@app/localization';
import { resolveSlidesBackendFailureMessage } from '../shared/backendFailureMessages';
import { createElementClipboard, provideElementClipboard } from '../features/elementClipboard';
import { createEditingCommands, provideEditingCommands } from '../features/editingCommands';
import { storeToRefs } from 'pinia';
import DeckViewer from '../ui/deck/DeckViewer.vue';
import { useSlidesPreviewLocalization } from '../features/previewRenderState/ui/useSlidesPreviewLocalization';
import SlidesStatusState from '../ui/shared/SlidesStatusState.vue';
import { useSlidesRenderStore } from '../store/slidesRenderStore';
import { useSlidesStore } from '../features/documentRuntime';
import { useSlidesUiStore } from '../store/slidesUiStore';
import type { SourceSelectionEditSubmitPayload } from '../features/sourceSelection';
import { usePresentationExportStore } from '../features/presentationExport';
import { manualEditPresentationTrace, useManualEditQueue, provideManualEditSubmission } from '../features/manualEditing/submission';
import { useSlidesManualSelectionStore } from '../features/manualEditing/selection';
import { useManualEditingLocalization } from '../features/manualEditing/ui';
import { useSlidesEditingInteractionStore } from '../features/editingInteraction';
import { refreshSlidesDocumentPresentation } from './orchestration/refreshSlidesDocumentPresentation';
import { useSlidesEditingHistoryStatus } from './orchestration/useSlidesEditingHistoryStatus';
import { useSlidesDocumentSave } from './orchestration/useSlidesDocumentSave';
import { slidesApi } from '../services/slidesApi';
import { prepareSlidesPresentation } from './orchestration/prepareSlidesPresentation';
import { useSlideThumbnails } from '../features/deckNavigator';

defineProps<{
  sourceEditBusy?: boolean;
}>();

const { slidesPreviewMessage } = useSlidesPreviewLocalization();
const emit = defineEmits<{
  sourceEditSubmit: [payload: SourceSelectionEditSubmitPayload];
}>();

const slidesStore = useSlidesStore();
const slidesRenderStore = useSlidesRenderStore();
const {
  currentDeckId,
  hasOpenDeck,
  documentBuildState,
} = storeToRefs(slidesStore);
const slidesUiStore = useSlidesUiStore();
const presentationExportStore = usePresentationExportStore();
const editingInteractionStore = useSlidesEditingInteractionStore();
const { manualEditingMessage } = useManualEditingLocalization();
const { message: translate } = useLocalization();

const documentRuntime = useSlidesDocumentRuntime();
watch(documentRuntime.presentedRevision, revision => {
  if (revision !== null && currentDeckId.value) manualEditPresentationTrace.recordPresented(currentDeckId.value, revision);
});
const manualEditSubmission = useManualEditQueue({
  readPresentedRevision: () => documentRuntime.presentedRevision.value,
  readSnapshot: () => ({ documentId: currentDeckId.value, buildState: documentBuildState.value,
    renderVersion: slidesRenderStore.renderModel?.version ?? null,
    presentationError: slidesStore.presentationError ?? slidesRenderStore.renderError?.detail ?? null }),
  createCommandId: () => crypto.randomUUID(),
  submit: command => slidesApi.submitManualEdit(command),
  preparePresentation: prepareSlidesPresentation,
  refreshDocument: refreshSlidesDocumentPresentation,
  message: manualEditingMessage,
  resolveBackendFailureMessage: error => resolveSlidesBackendFailureMessage(error, translate),
  trace: manualEditPresentationTrace,
});
provideManualEditSubmission(manualEditSubmission);
provideElementClipboard(createElementClipboard(manualEditSubmission));
provideEditingCommands(createEditingCommands(manualEditSubmission));
useSlidesDocumentSave(manualEditSubmission);
useSlidesEditingHistoryStatus();
useSlideThumbnails();

/** 文档身份重置交互；渲染刷新只由正式 revision 驱动，与页面挂载先后无关。 */
watch(currentDeckId, () => {
  slidesUiStore.$reset();
  useSlidesManualSelectionStore().$reset();
  presentationExportStore.$reset();
  editingInteractionStore.$reset();
  manualEditPresentationTrace.clear();
}, { immediate: true });

</script>
