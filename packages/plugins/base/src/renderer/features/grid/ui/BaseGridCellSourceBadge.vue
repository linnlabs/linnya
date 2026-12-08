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
    descriptionId?: string;
    translate?: GridTranslateFn;
  }>(),
  {
    descriptionId: undefined,
    translate: defaultGridMessageTranslate,
  }
);

const tooltipText = computed(() => formatAgentCellSourceTooltip(props.source, props.translate));
</script>

<template>
  <template v-if="tooltipText">
    <span
      class="base-grid__cell-source-dot"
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
