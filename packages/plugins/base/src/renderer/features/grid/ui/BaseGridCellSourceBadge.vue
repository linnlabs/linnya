<script setup lang="ts">
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatAgentCellSourceTooltip } from '../functions/gridCellSource';

const props = withDefaults(
  defineProps<{
    source: SemanticRecordCellSource | null | undefined;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const tooltipText = computed(() => formatAgentCellSourceTooltip(props.source, props.translate));
</script>

<template>
  <span
    v-if="tooltipText"
    class="base-grid__cell-source-dot"
    data-cell-source="true"
    data-cell-source-kind="run"
    :data-linnya-tooltip="tooltipText"
    :aria-label="tooltipText"
  />
</template>
