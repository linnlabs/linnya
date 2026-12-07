<script setup lang="ts">
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { formatCellSourceSummary } from '../functions/gridCellSource';

const props = withDefaults(
  defineProps<{
    source: SemanticRecordCellSource | null | undefined;
    withExpand?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    withExpand: false,
    translate: defaultGridMessageTranslate,
  }
);

const summary = computed(() => formatCellSourceSummary(props.source, props.translate));
</script>

<template>
  <span
    v-if="summary"
    class="base-grid__cell-source"
    :class="[
      `base-grid__cell-source--${summary.kind}`,
      { 'base-grid__cell-source--with-expand': withExpand },
    ]"
    data-cell-source="true"
    :data-cell-source-kind="summary.kind"
    :data-linnya-tooltip="summary.detailText"
    :aria-label="summary.detailText"
  >
    {{ summary.shortLabel }}
  </span>
</template>
