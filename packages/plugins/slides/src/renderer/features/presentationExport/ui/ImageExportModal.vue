<template>
  <PresentationExportModalFrame format="images" :title="message('slides.export.images.title')">
    <p class="slides-export-modal__description">
      {{ message('slides.export.images.description') }}
    </p>
    <fieldset class="slides-export-modal__choice-group">
      <legend>{{ message('slides.export.images.resolution') }}</legend>
      <CustomRadio
        v-for="option in imageOptions"
        :key="option.value"
        :model-value="imageWidthPx"
        :value="option.value"
        name="slides-export-image-width"
        :disabled="isExporting"
        @update:model-value="updateImageWidth"
      >
        <span class="slides-export-modal__choice-label">{{ option.label }}</span>
        <span class="slides-export-modal__choice-description">{{ option.description }}</span>
      </CustomRadio>
    </fieldset>
    <div v-if="isExporting" class="slides-export-modal__progress">
      <div class="slides-export-modal__progress-summary">
        <span>{{ progressLabel }}</span>
        <span>{{ progressPercent }}%</span>
      </div>
      <div
        class="slides-export-modal__progress-track"
        role="progressbar"
        :aria-label="message('slides.export.images.progressLabel')"
        :aria-valuenow="progressPercent"
        :aria-valuetext="progressLabel"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <span
          class="slides-export-modal__progress-value"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
    </div>
  </PresentationExportModalFrame>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { CustomRadio } from '@linnya/renderer-ui';
import {
  PRESENTATION_EXPORT_IMAGE_WIDTHS,
  isPresentationExportImageWidth,
  type PresentationExportImageWidth,
} from '@plugin/slides/shared/presentationExport';
import { useSlidesStore } from '../../documentRuntime';
import {
  resolvePresentationExportPixelSize,
  resolvePresentationImageExportProgressPercent,
} from '../functions/presentationExportOptions';
import { usePresentationExportStore } from '../store/presentationExportStore';
import PresentationExportModalFrame from './PresentationExportModalFrame.vue';
import { usePresentationExportMessages } from './usePresentationExportMessages';

const message = usePresentationExportMessages();
const exportStore = usePresentationExportStore();
const slidesStore = useSlidesStore();
const {
  completedImagePages,
  imageWidthPx,
  isExporting,
  totalImagePages,
} = storeToRefs(exportStore);

const progressPercent = computed(() => resolvePresentationImageExportProgressPercent({
  completedPages: completedImagePages.value,
  totalPages: totalImagePages.value,
}));
const progressLabel = computed(() => {
  if (totalImagePages.value === 0) return message('slides.export.images.preparing');
  if (completedImagePages.value === totalImagePages.value) return message('slides.export.images.saving');
  return message('slides.export.images.progress', {
    completed: completedImagePages.value,
    total: totalImagePages.value,
  });
});

const optionNames = computed<Readonly<Record<PresentationExportImageWidth, string>>>(() => ({
  1280: message('slides.export.images.standard'),
  1920: message('slides.export.images.highDefinition'),
  3840: '4K',
}));

const imageOptions = computed(() => PRESENTATION_EXPORT_IMAGE_WIDTHS.map(width => {
  const size = slidesStore.deckPreview
    ? resolvePresentationExportPixelSize({
        widthPx: width,
        slideWidth: slidesStore.deckPreview.slideSize.width,
        slideHeight: slidesStore.deckPreview.slideSize.height,
      })
    : null;
  return {
    value: width,
    label: optionNames.value[width],
    description: size
      ? message('slides.export.images.pixelSize', { width: size.width, height: size.height })
      : message('slides.export.images.pixelWidth', { width }),
  };
}));

function updateImageWidth(value: string | number | boolean): void {
  if (isPresentationExportImageWidth(value)) {
    exportStore.setImageWidth(value);
  }
}
</script>
