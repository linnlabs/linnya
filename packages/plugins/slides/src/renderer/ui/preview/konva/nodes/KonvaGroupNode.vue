<template>
  <v-group
    :__use-strict-mode="true"
    :config="groupConfig"
  >
    <KonvaNodeRenderer
      v-for="child in sortedChildren"
      :key="child.id"
      :node="child"
      :image-resources="props.imageResources"
      :chart-resources="props.chartResources"
      :preview-translations="props.previewTranslations"
      :hidden-text-element-ids="props.hiddenTextElementIds"
      :manual-visual-previews="props.manualVisualPreviews"
    />
  </v-group>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { VGroup } from '../konvaComponents';
import type { GroupRenderNode } from '../../../../types/render';
import type { SlideImageResourceMap } from '../../../../features/renderImageResources';
import type { SlideChartResourceMap } from '../../../../features/renderChartResources';
import KonvaNodeRenderer from './KonvaNodeRenderer.vue';
import { buildGroupConfig, sortNodesByZIndex } from '../../../../features/konvaPreview';
import type { ManualEditingTranslationPreview, ManualEditingVisualPreview } from '../../../../features/manualEditing/preview';

const props = defineProps<{
  node: GroupRenderNode;
  imageResources: SlideImageResourceMap;
  chartResources: SlideChartResourceMap;
  previewTranslations?: ReadonlyMap<string, ManualEditingTranslationPreview>;
  hiddenTextElementIds?: ReadonlySet<string>;
  manualVisualPreviews?: readonly ManualEditingVisualPreview[];
}>();

const groupConfig = computed(() => buildGroupConfig(props.node));

const sortedChildren = computed(() =>
  sortNodesByZIndex(props.node.children),
);
</script>
