<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { computed } from 'vue';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { GridCopyState } from '../orchestration/useGridCopyController';
import type { GridInvalidReferenceNotice } from '../functions/gridColumnMenu';
import type { GenerationKind } from '../functions/gridGeneration';
import type { ActiveGenerationBatch } from '../orchestration/useGridGeneration';
import BaseGridGenerationBar from './BaseGridGenerationBar.vue';

const props = defineProps<{
  invalidReferenceNotices: readonly GridInvalidReferenceNotice[];
  copyState: GridCopyState;
  generationBatch?: ActiveGenerationBatch | null;
  generationBatches?: readonly ActiveGenerationBatch[];
  translate: GridTranslateFn;
}>();

const effectiveGenerationBatches = computed<readonly ActiveGenerationBatch[]>(() => {
  if (props.generationBatches !== undefined) return props.generationBatches;
  return props.generationBatch ? [props.generationBatch] : [];
});

const emit = defineEmits<{
  stopGeneration: [columnId: string];
  retryGenerationFailed: [columnId: string];
  continueGenerationRemaining: [columnId: string];
  openGenerationRollout: [columnId: string];
  openModelSettings: [kind: GenerationKind];
  dismissGeneration: [columnId: string];
  cancelCopy: [];
}>();
</script>

<template>
  <BaseGridGenerationBar
    v-for="batch in effectiveGenerationBatches"
    :key="`${batch.columnId}:${batch.batchId ?? 'notice'}`"
    :batch="batch"
    :translate="translate"
    @stop="emit('stopGeneration', $event)"
    @retry-failed="emit('retryGenerationFailed', $event)"
    @continue-remaining="emit('continueGenerationRemaining', $event)"
    @open-rollout="emit('openGenerationRollout', $event)"
    @open-model-settings="emit('openModelSettings', $event)"
    @dismiss="emit('dismissGeneration', $event)"
  />
  <div
    v-if="invalidReferenceNotices.length > 0"
    class="base-grid__invalid-refs"
    role="status"
    data-invalid-references="true"
  >
    <p
      v-for="item in invalidReferenceNotices"
      :key="item.key"
      class="base-grid__invalid-ref-item"
      :data-invalid-ref-usage="item.usage"
    >
      {{ item.message }}
    </p>
  </div>
  <!-- 跨窗口复制会连续更新进度，取消入口在读取结束前必须一直可用。 -->
  <div v-if="copyState.active" class="base-table__operation" role="status">
    {{ formatGridMessage(translate, 'base.grid.copy.progress', {
      loaded: copyState.loadedRows, total: copyState.totalRows,
    }) }}
    <BaseButton variant="plain" size="sm" @click="emit('cancelCopy')">
      {{ formatGridMessage(translate, 'base.grid.action.cancel') }}
    </BaseButton>
  </div>
</template>
