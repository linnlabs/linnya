<template>
  <PresentationExportModalFrame format="pptx" :title="message('slides.export.pptx.title')">
    <p class="slides-export-modal__description">
      {{ message('slides.export.pptx.description') }}
    </p>
    <CustomCheckbox
      :model-value="convertChartsToImages"
      @update:model-value="updateChartMode"
    >
      {{ message('slides.export.pptx.chartsAsImages') }}
      <template #description>
        {{ message('slides.export.pptx.chartsAsImagesHint') }}
      </template>
    </CustomCheckbox>
  </PresentationExportModalFrame>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CustomCheckbox } from '@linnya/renderer-ui';
import { usePresentationExportStore } from '../store/presentationExportStore';
import PresentationExportModalFrame from './PresentationExportModalFrame.vue';
import { usePresentationExportMessages } from './usePresentationExportMessages';

const message = usePresentationExportMessages();
const exportStore = usePresentationExportStore();
const convertChartsToImages = computed(() => exportStore.chartMode === 'image');

function updateChartMode(value: boolean | Array<string | number | boolean>): void {
  if (typeof value === 'boolean') {
    exportStore.setChartMode(value ? 'image' : 'native');
  }
}
</script>
