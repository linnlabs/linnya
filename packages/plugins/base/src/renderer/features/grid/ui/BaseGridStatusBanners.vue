<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import { formatTaskMessage } from '../definitions/taskMessages';
import type { GridInvalidReferenceNotice } from '../functions/gridColumnMenu';
import type { GenerationKind } from '../functions/gridGeneration';
import type { ActiveGenerationBatch } from '../orchestration/useGridGeneration';
import type { GridTaskNotice } from '../orchestration/useGridTasks';
import BaseGridGenerationBar from './BaseGridGenerationBar.vue';

export interface GridStatusBannerModel {
  readonly isError: boolean;
  readonly text: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly secondaryLabel?: string;
  readonly onSecondaryAction?: () => void;
}

const props = defineProps<{
  invalidReferenceNotices: readonly GridInvalidReferenceNotice[];
  statusBanner: GridStatusBannerModel | null;
  generationBatch?: ActiveGenerationBatch | null;
  generationBatches?: readonly ActiveGenerationBatch[];
  taskNotice?: GridTaskNotice | null;
  translate?: GridTranslateFn;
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
  clearTaskNotice: [];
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
    v-if="taskNotice"
    class="base-grid__status-bar base-grid__status-bar--error"
    role="alert"
    data-task-notice-banner="true"
  >
    <span class="base-grid__status-text">{{ taskNotice.text }}</span>
    <span class="base-grid__status-actions">
      <BaseButton variant="ghost" size="sm" @click="emit('clearTaskNotice')">
        {{ formatTaskMessage(translate, 'base.grid.task.clearNoticeAria') }}
      </BaseButton>
    </span>
  </div>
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
  <div
    v-if="statusBanner"
    class="base-grid__status-bar"
    :class="{ 'base-grid__status-bar--error': statusBanner.isError }"
    :role="statusBanner.isError ? 'alert' : 'status'"
  >
    <span class="base-grid__status-text">{{ statusBanner.text }}</span>
    <span class="base-grid__status-actions">
      <BaseButton variant="ghost" size="sm" @click="statusBanner.onAction">
        {{ statusBanner.actionLabel }}
      </BaseButton>
      <BaseButton
        v-if="statusBanner.secondaryLabel && statusBanner.onSecondaryAction"
        variant="ghost"
        size="sm"
        @click="statusBanner.onSecondaryAction"
      >
        {{ statusBanner.secondaryLabel }}
      </BaseButton>
    </span>
  </div>
</template>
