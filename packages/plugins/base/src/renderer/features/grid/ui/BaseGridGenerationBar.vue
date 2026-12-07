<script setup lang="ts">
import { BaseButton, IconButton } from '@linnya/renderer-ui';
import { CloseIcon, LoadingIcon, RefreshIcon, SettingsIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { GenerationKind } from '../functions/gridGeneration';
import type { ActiveGenerationBatch } from '../orchestration/useGridGeneration';

const props = withDefaults(
  defineProps<{
    batch: ActiveGenerationBatch;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  stop: [columnId: string];
  retryFailed: [columnId: string];
  openRollout: [columnId: string];
  openModelSettings: [kind: GenerationKind];
  dismiss: [columnId: string];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const summaryText = computed(() => {
  const b = props.batch;
  if (b.notice) return b.notice;
  const key: GenerationMessageKey =
    b.progress.state === 'running'
      ? 'base.grid.generation.barRunning'
      : b.progress.state === 'stopped'
        ? 'base.grid.generation.barStopped'
        : b.progress.state === 'consecutive_failures'
          ? 'base.grid.generation.barConsecutiveFailures'
          : 'base.grid.generation.barFinished';
  let text = tGen(key, {
    column: b.columnLabel,
    done: b.stats.completed,
    total: b.stats.total,
  });
  if (b.stats.failedRowIds.length > 0) {
    text += tGen('base.grid.generation.barFailedSuffix', { count: b.stats.failedRowIds.length });
  }
  if (b.stats.skippedCount > 0) {
    text += tGen('base.grid.generation.barSkippedSuffix', { count: b.stats.skippedCount });
  }
  return text;
});

const hasError = computed(
  () => props.batch.stats.failedRowIds.length > 0 || Boolean(props.batch.errorReason)
);
</script>

<template>
  <div
    class="base-grid-gen__bar"
    :class="{ 'base-grid-gen__bar--error': hasError }"
    :role="hasError ? 'alert' : 'status'"
    data-generation-bar="true"
    :data-generation-bar-state="batch.progress.state"
  >
    <div class="base-grid-gen__bar-main">
      <LoadingIcon v-if="batch.stats.isRunning" class="base-grid-gen__spinner" aria-hidden="true" />
      <span class="base-grid-gen__bar-text">{{ summaryText }}</span>
      <span
        v-if="batch.errorReason"
        class="base-grid-gen__bar-reason"
        data-generation-bar-reason="true"
      >
        {{ batch.errorReason }}
      </span>
    </div>

    <div class="base-grid-gen__bar-actions">
      <BaseButton
        v-if="batch.modelMissingKind"
        variant="secondary"
        size="sm"
        data-generation-bar-configure="true"
        @click="emit('openModelSettings', batch.modelMissingKind)"
      >
        <template #icon><SettingsIcon /></template>
        {{ tGen('base.grid.generation.openModelSettings') }}
      </BaseButton>

      <BaseButton
        v-if="batch.stats.isRunning"
        variant="secondary"
        size="sm"
        data-generation-bar-stop="true"
        @click="emit('stop', batch.columnId)"
      >
        {{ tGen('base.grid.generation.barStop') }}
      </BaseButton>

      <BaseButton
        v-if="!batch.stats.isRunning && batch.stats.failedRowIds.length > 0"
        variant="secondary"
        size="sm"
        data-generation-bar-retry="true"
        @click="emit('retryFailed', batch.columnId)"
      >
        <template #icon><RefreshIcon /></template>
        {{ tGen('base.grid.generation.barRetryFailed', { count: batch.stats.failedRowIds.length }) }}
      </BaseButton>

      <BaseButton
        v-if="!batch.stats.isRunning && batch.isSample"
        variant="primary"
        size="sm"
        data-generation-bar-rollout="true"
        @click="emit('openRollout', batch.columnId)"
      >
        {{ tGen('base.grid.generation.barOpenRollout') }}
      </BaseButton>

      <IconButton
        v-if="!batch.stats.isRunning"
        size="xs"
        variant="ghost"
        :label="formatGridMessage(translate, 'base.grid.action.close')"
        data-generation-bar-close="true"
        @click="emit('dismiss', batch.columnId)"
      >
        <CloseIcon />
      </IconButton>
    </div>
  </div>
</template>
