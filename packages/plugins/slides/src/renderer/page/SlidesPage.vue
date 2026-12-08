<template>
  <div class="slides-page">
    <SlidesView
      :source-edit-busy="isSubmitting"
      @source-edit-submit="submitElementAiEdit"
    />
    <PresentationExportModals />
  </div>
</template>

<script lang="ts">
import { Stage } from 'konva/lib/Stage';

/** 首个 Konva 场景缓冲的原生 2D 初始化约 22 ms；独立舞台建完即还给浏览器，不保留文档或像素。 */
export function prepareSlideStage(): void {
  const stage = new Stage({ container: document.createElement('div'), width: 1, height: 1 });
  stage.destroy();
}
</script>

<script setup lang="ts">
import SlidesView from './SlidesView.vue';
import { useSlidesElementAiEditWorkflow } from '../features/elementAiEdit';
import { PresentationExportModals } from '../features/presentationExport';

const {
  isSubmitting,
  submitElementAiEdit,
} = useSlidesElementAiEditWorkflow();
</script>
