<template>
  <KonvaTextFrame :node="node">
    <v-text
      v-for="(line, idx) in flattenedLines"
      :key="idx"
      :__use-strict-mode="true"
      :config="line"
    />
    <v-image
      v-for="formula in inlineFormulaImages"
      :key="formula.key"
      :__use-strict-mode="true"
      :config="formula.config"
    />
  </KonvaTextFrame>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import KonvaTextFrame from './KonvaTextFrame.vue';
import { VImage, VText } from '../konvaComponents';
import type { TextRenderNode } from '../../../../types/render';
import type { SlideImageResourceMap } from '../../../../features/renderImageResources';
import { buildTextLineConfigs } from '../../../../features/konvaPreview';
import { buildInlineFormulaImageConfigs } from '../../../../features/formulaRendering';

const props = defineProps<{
  node: TextRenderNode;
  imageResources?: SlideImageResourceMap;
}>();

const emptyImageResources: SlideImageResourceMap = new Map();

const flattenedLines = computed(() => buildTextLineConfigs(props.node));
const inlineFormulaImages = computed(() => buildInlineFormulaImageConfigs(
  props.node,
  props.imageResources ?? emptyImageResources,
));
</script>
