<template>
  <div class="presentation-card presentation-action-card">
    <ToolActivityIndicator v-if="presentation.status === 'loading'" :running-label="loadingText" />

    <div v-else-if="presentation.status === 'success'" class="content-container">
      <div v-if="resultAction" class="result-action">
        <span>{{ resultAction.verb }}</span>
        <button
          v-if="resultAction.canOpen"
          type="button"
          class="presentation-link"
          :title="resultAction.title"
          @click="openPresentation"
        >
          <MiddleTruncateText :text="resultAction.title" />
        </button>
        <span v-else class="presentation-name" :title="resultAction.title">
          <MiddleTruncateText :text="resultAction.title" />
        </span>
        <span>{{ slidesToolCardMessage('slides.tool.export.period') }}</span>
      </div>

      <div v-if="summaryLines.length > 0" class="summary-list">
        <div v-for="line in summaryLines" :key="line" class="summary-item">
          {{ line }}
        </div>
      </div>

    </div>

    <div v-else-if="presentation.status === 'error'" class="error-state">
      <span>{{ slidesToolCardMessage('slides.tool.export.failed') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { MiddleTruncateText } from '@linnya/renderer-ui';
import { ToolActivityIndicator } from '@plugin/renderer/executionPresentation';
import { computed } from 'vue';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import type { ToolCardPresentation } from '@linnya/plugin-host-contract/renderer/toolUi';
import type { SlidesExportPresentationData } from '../definitions/slidesToolPresentation';
import { useSlidesToolCardLocalization } from '../ui/useSlidesToolCardLocalization';

interface ResultAction {
  verb: string;
  title: string;
  canOpen: boolean;
}

const props = defineProps<{
  presentation: ToolCardPresentation<SlidesExportPresentationData>;
  messageId?: string;
}>();

const navigation = getWorkspaceNavigationPort();
const { slidesToolCardMessage } = useSlidesToolCardLocalization();

const presentationId = computed(() => props.presentation.data.presentationId ?? undefined);
const resultAction = computed<ResultAction | null>(() => {
  const title = props.presentation.data.fileName;
  if (!title) return null;
  return {
    verb: slidesToolCardMessage('slides.tool.export.done'),
    title,
    canOpen: !!presentationId.value,
  };
});
const summaryLines = computed(() => {
  const sizeBytes = props.presentation.data.sizeBytes;
  return sizeBytes === null ? [] : [slidesToolCardMessage('slides.tool.export.fileSize', {
    size: Math.round(sizeBytes / 1024),
  })];
});

const loadingText = computed(() => {
  if (props.presentation.status !== 'loading') return '';
  return slidesToolCardMessage('slides.tool.export.loading');
});

function openPresentation() {
  if (!presentationId.value) return;
  void navigation.openDocumentTarget({
    documentId: presentationId.value,
    type: 'slides',
    projectId: null,
  });
}

</script>
