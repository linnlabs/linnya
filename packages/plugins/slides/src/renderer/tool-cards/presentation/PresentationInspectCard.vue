<template>
  <div class="presentation-card presentation-inspect-card">
    <ToolActivityIndicator v-if="presentation.status === 'loading'" :running-label="slidesToolCardMessage('slides.tool.inspect.loading')" />

    <div v-else-if="presentation.status === 'success'" class="content-container">
      <div class="meta-line">
        {{ slidesToolCardMessage('slides.tool.inspect.slideCount', { count: slideCount ?? pages.length }) }}
      </div>

      <div v-if="pages.length > 0" class="page-list">
        <div v-for="page in pages" :key="page.slideNumber" class="page-item">
          <div class="page-item__title">
            {{ slidesToolCardMessage('slides.tool.inspect.slideTitle', { number: page.slideNumber }) }}
            <span v-if="page.layoutKey"> · {{ page.layoutKey }}</span>
          </div>
          <div class="page-item__meta">
            {{ slidesToolCardMessage('slides.tool.inspect.elementCount', { count: page.elementCount ?? 0 }) }}
            <span v-if="typeof page.editableTargetCount === 'number'"> · {{ slidesToolCardMessage('slides.tool.inspect.editableTargetCount', { count: page.editableTargetCount }) }}</span>
          </div>
          <div class="page-item__actions">
            <button
              type="button"
              class="action-button"
              @click="openSlide(page.slideNumber)"
            >
              {{ slidesToolCardMessage('slides.tool.inspect.openSlide') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="presentation.status === 'error'" class="error-state">
      <span>{{ slidesToolCardMessage('slides.tool.inspect.failed') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ToolActivityIndicator } from '@plugin/renderer/executionPresentation';
import { computed } from 'vue';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import type { ToolCardPresentation } from '@linnya/plugin-host-contract/renderer/toolUi';
import type { SlidesInspectPresentationData } from '../definitions/slidesToolPresentation';
import { useSlidesToolCardLocalization } from '../ui/useSlidesToolCardLocalization';

const props = defineProps<{
  presentation: ToolCardPresentation<SlidesInspectPresentationData>;
  messageId?: string;
}>();

const navigation = getWorkspaceNavigationPort();
const { slidesToolCardMessage } = useSlidesToolCardLocalization();

const pages = computed(() => props.presentation.data.pages);
const presentationId = computed(() => props.presentation.data.presentationId);
const slideCount = computed(() => props.presentation.data.slideCount);

function openSlide(slideNumber: number) {
  if (!presentationId.value) return;
  void navigation.openDocumentTarget({
    documentId: presentationId.value,
    type: 'slides',
    projectId: null,
    parameters: {
      slideNumber,
    },
  });
}
</script>
