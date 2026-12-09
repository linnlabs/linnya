<script setup lang="ts">
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatAgentCellSourceTooltip } from '../functions/gridCellSource';

const props = withDefaults(
  defineProps<{
    writtenAt: number | undefined;
    inline?: boolean;
    descriptionId?: string;
    translate?: GridTranslateFn;
  }>(),
  {
    descriptionId: undefined,
    translate: defaultGridMessageTranslate,
  }
);

const tooltipText = computed(() => formatAgentCellSourceTooltip(props.writtenAt, props.translate));
</script>

<template>
  <template v-if="tooltipText">
    <span
      class="base-grid__cell-source-dot"
      :class="{ 'base-grid__cell-source-dot--inline': inline }"
      data-cell-source="true"
      data-cell-source-kind="run"
      :data-linnya-tooltip="tooltipText"
      aria-hidden="true"
    />
    <span v-if="descriptionId" :id="descriptionId" class="base-grid__sr-only">
      {{ tooltipText }}
    </span>
  </template>
</template>
