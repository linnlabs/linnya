<template>
  <v-group :__use-strict-mode="true" :config="groupConfig">
    <v-rect v-if="boxConfig" :__use-strict-mode="true" :config="boxConfig" />
    <v-group v-if="contentClip" :__use-strict-mode="true" :config="contentClip">
      <slot />
    </v-group>
    <slot v-else />
  </v-group>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { VGroup, VRect } from '../konvaComponents';
import type { TextRenderNode } from '../../../../types/render';
import { buildTextBoxRectConfig, buildTextContentClipGroupConfig, buildTextGroupConfig } from '../../../../features/konvaPreview';

const props = defineProps<{ node: TextRenderNode }>();
const groupConfig = computed(() => buildTextGroupConfig(props.node));
const boxConfig = computed(() => buildTextBoxRectConfig(props.node));
const contentClip = computed(() => buildTextContentClipGroupConfig(props.node));
</script>
