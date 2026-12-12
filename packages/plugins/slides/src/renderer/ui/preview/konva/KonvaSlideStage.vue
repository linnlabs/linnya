<!-- Slides 节点完全由 RenderModel 驱动；所有 v-* 使用 strict config，禁止保留画布侧隐式状态。 -->
<template>
  <div class="konva-slide-stage">
    <v-stage
      :__use-strict-mode="true"
      :config="stageConfig"
    >
      <!-- 背景层：不接受交互 -->
      <SlideBackgroundLayer v-if="!hasBackdrop"
        :background="props.slideRender.background"
        :image-resource="backgroundImageResource"
        :logical-size="logicalSize"
        :transform="contentTransform"
      />

      <!-- 内容层：渲染所有元素 -->
      <SlideContentLayer
        :elements="props.slideRender.elements"
        :image-resources="props.imageResources"
        :chart-resources="props.chartResources"
        :logical-size="logicalSize"
        :transform="contentTransform"
        :preview-translations="props.previewTranslations"
        :hidden-text-element-ids="props.hiddenTextElementIds"
        :manual-visual-previews="props.manualVisualPreviews"
      >
        <SlideBackgroundLayer v-if="hasBackdrop" embedded
          :background="props.slideRender.background" :image-resource="backgroundImageResource"
          :logical-size="logicalSize" :transform="contentTransform" />
      </SlideContentLayer>

      <PendingInsertionLayer
        :insertions="props.pendingInsertions ?? []"
        :logical-size="logicalSize"
        :transform="contentTransform"
      />

      <!-- Overlay 层：选中 / 诊断高亮（FE-K4 填充） -->
      <SlideOverlayLayer
        :transform="contentTransform"
        :selected-targets="props.selectedTargets"
        :hovered-target="props.hoveredTarget"
        :manual-hovered-target="props.manualHoveredTarget"
        :marquee-rect="props.marqueeRect"
        :manual-selected-targets="props.manualSelectedTargets"
        :snap-guides="props.snapGuides"
        :pending-insertions="props.pendingInsertions"
        :slide-size="props.slideSize"
      />
    </v-stage>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { VStage } from './konvaComponents';
import { useKonvaStage } from '../../../features/konvaPreview/stage';
import type { RenderSlideSize, SlideRenderModel } from '../../../types/render';
import {
  SLIDE_BACKGROUND_IMAGE_RESOURCE_KEY,
  type SlideImageResourceMap,
} from '../../../features/renderImageResources';
import type { SlideChartResourceMap } from '../../../features/renderChartResources';
import type {
  SourceSelectableElement,
  SourceSelectionRect,
} from '../../../features/sourceSelection';
import SlideBackgroundLayer from './layers/SlideBackgroundLayer.vue';
import SlideContentLayer from './layers/SlideContentLayer.vue';
import PendingInsertionLayer from './layers/PendingInsertionLayer.vue';
import type { EditingInsertionPreview } from '../../../features/editingPreview';
import SlideOverlayLayer from './layers/SlideOverlayLayer.vue';
import type { ManualEditableTarget } from '../../../features/manualEditing/selection';
import type { ManualEditingTranslationPreview, ManualEditingVisualPreview } from '../../../features/manualEditing/preview';

const props = defineProps<{
  slideRender: SlideRenderModel;
  imageResources: SlideImageResourceMap;
  chartResources: SlideChartResourceMap;
  slideSize: RenderSlideSize;
  rasterScale: number;
  selectedTargets: readonly SourceSelectableElement[];
  hoveredTarget: SourceSelectableElement | null;
  marqueeRect: SourceSelectionRect | null;
  previewTranslations?: ReadonlyMap<string, ManualEditingTranslationPreview>;
  manualSelectedTargets?: readonly ManualEditableTarget[];
  manualHoveredTarget?: { readonly elementId: string; readonly polygon: readonly { readonly x: number; readonly y: number }[] } | null;
  snapGuides?: readonly { readonly axis: 'x' | 'y'; readonly position: number; readonly from: number; readonly to: number }[];
  pendingInsertions?: readonly EditingInsertionPreview[];
  hiddenTextElementIds?: ReadonlySet<string>;
  manualVisualPreviews?: readonly ManualEditingVisualPreview[];
}>();

// 卡片读取已绘制的同层像素；异步背景图更新也会触发该层整页重绘。
const hasBackdrop = computed(() => props.slideRender.elements.some(node => node.kind === 'shape' && node.backdrop));
const backgroundImageResource = computed(() => (
  props.imageResources.get(SLIDE_BACKGROUND_IMAGE_RESOURCE_KEY) ?? null
));

const slideSize = computed<RenderSlideSize>(() => props.slideSize);
const rasterScale = computed(() => props.rasterScale);

const {
  logicalSize,
  stageConfig,
  contentTransform,
} = useKonvaStage({
  slideSize,
  rasterScale,
});

</script>
