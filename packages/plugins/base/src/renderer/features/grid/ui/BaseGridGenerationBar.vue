<script setup lang="ts">
import { BaseButton, IconButton } from '@linnya/renderer-ui';
import { CloseIcon, LoadingIcon, RefreshIcon, SettingsIcon, StopCircleIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import {
  formatGenerationFailureReason,
} from '../functions/gridGenerationPrompt';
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
  continueRemaining: [columnId: string];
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

const failedCount = computed(() => props.batch.stats.failedRowIds.length);
const notStartedCount = computed(() => props.batch.stats.notStartedRowIds.length);
const skippedCount = computed(() => props.batch.stats.skippedCount);

const baseSummaryText = computed(() => {
  const b = props.batch;
  if (b.notice) return b.notice;
  if (b.progress.state === 'stopping') {
    return tGen('base.grid.generation.barStopping', { count: b.progress.inFlightCount });
  }
  const key: GenerationMessageKey =
    b.progress.state === 'running'
      ? 'base.grid.generation.barRunning'
      : b.progress.state === 'stopped'
        ? notStartedCount.value > 0
          ? 'base.grid.generation.barStoppedDone'
          : 'base.grid.generation.barStopped'
        : b.progress.state === 'consecutive_failures'
          ? 'base.grid.generation.barConsecutiveFailures'
          : 'base.grid.generation.barFinished';
  return tGen(key, {
    column: b.columnLabel,
    done: b.stats.completed,
    total: b.stats.total,
  });
});

// 进行中与停止未生成均保持中性；只有全部结束且存在真实失败项时，才以警示色标出失败数这一段。
const showFinishedFailureAlert = computed(
  () => !props.batch.stats.isRunning && (failedCount.value > 0 || Boolean(props.batch.errorReason))
);

const formattedError = computed(() => {
  const b = props.batch;
  if (!b.errorReason && !b.errorMessage) return null;
  return formatGenerationFailureReason(
    { code: b.errorReason, message: b.errorMessage },
    props.translate
  );
});
</script>

<template>
  <div
    class="base-grid-gen__bar"
    :role="showFinishedFailureAlert ? 'alert' : 'status'"
    data-generation-bar="true"
    :data-generation-bar-state="batch.progress.state"
  >
    <div class="base-grid-gen__bar-main">
      <LoadingIcon v-if="batch.stats.isRunning" class="base-grid-gen__spinner" aria-hidden="true" />
      <span class="base-grid-gen__bar-text">{{ baseSummaryText }}</span>
      <template v-if="!batch.notice && !batch.stats.isRunning && notStartedCount > 0">
        <span class="base-grid-gen__bar-sep" aria-hidden="true">·</span>
        <span class="base-grid-gen__bar-cancelled" data-generation-bar-cancelled="true">
          {{ tGen('base.grid.generation.barStoppedRemaining', { count: notStartedCount }) }}
        </span>
      </template>
      <template v-if="!batch.notice && failedCount > 0">
        <span class="base-grid-gen__bar-sep" aria-hidden="true">·</span>
        <span
          class="base-grid-gen__bar-failed"
          :class="{ 'base-grid-gen__bar-failed--alert': showFinishedFailureAlert }"
          data-generation-bar-failed="true"
          :data-generation-bar-failed-alert="showFinishedFailureAlert ? 'true' : undefined"
        >
          {{ tGen('base.grid.generation.barFailedCount', { count: failedCount }) }}
        </span>
      </template>
      <template v-if="!batch.notice && skippedCount > 0">
        <span class="base-grid-gen__bar-sep" aria-hidden="true">·</span>
        <span class="base-grid-gen__bar-skipped" data-generation-bar-skipped="true">
          {{ tGen('base.grid.generation.barSkippedCount', { count: skippedCount }) }}
        </span>
      </template>
      <template v-if="formattedError">
        <span class="base-grid-gen__bar-sep" aria-hidden="true">·</span>
        <span
          class="base-grid-gen__bar-reason"
          :title="formattedError.tooltip"
          :data-linnya-tooltip="formattedError.tooltip"
          data-generation-bar-reason="true"
        >
          {{ formattedError.text }}
        </span>
      </template>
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
        v-if="batch.progress.state === 'running'"
        variant="secondary"
        size="sm"
        data-generation-bar-stop="true"
        @click="emit('stop', batch.columnId)"
      >
        <template #icon><StopCircleIcon /></template>
        {{ tGen('base.grid.generation.barStop') }}
      </BaseButton>

      <BaseButton
        v-if="!batch.stats.isRunning && notStartedCount > 0"
        variant="secondary"
        size="sm"
        data-generation-bar-continue="true"
        @click="emit('continueRemaining', batch.columnId)"
      >
        {{ tGen('base.grid.generation.barContinueRemaining', { count: notStartedCount }) }}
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
        v-if="!batch.stats.isRunning && batch.isSample && batch.stats.total > 0"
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
