<script setup lang="ts">
import { BaseButton, CustomRadio } from '@linnya/renderer-ui';
import { SettingsIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import {
  GENERATION_SINGLE_BATCH_LIMIT,
  type GenerationKind,
  type GenerationRolloutScopeKind,
  type GenerationScopeEstimate,
} from '../functions/gridGeneration';
import type { ActiveGenerationBatch } from '../orchestration/useGridGeneration';

const props = withDefaults(
  defineProps<{
    kind: GenerationKind;
    unavailableModelReason: string | null;
    activeBatch: ActiveGenerationBatch | null;
    scopeKind: GenerationRolloutScopeKind;
    selectedRowCount: number;
    staleCount: number;
    scopeEstimate: GenerationScopeEstimate;
    sampleMode: 'default' | 'one';
    defaultSampleCount: number;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  'update:scopeKind': [value: GenerationRolloutScopeKind];
  'update:sampleMode': [value: 'default' | 'one'];
  openModelSettings: [kind: GenerationKind];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}
</script>

<template>
  <div
    v-if="unavailableModelReason"
    class="base-grid-gen__model-alert"
    role="alert"
    data-generation-model-unavailable="true"
  >
    <span class="base-grid-gen__model-alert-text">{{ unavailableModelReason }}</span>
    <BaseButton
      variant="secondary"
      size="sm"
      data-generation-configure-model="true"
      @click="emit('openModelSettings', kind)"
    >
      <template #icon><SettingsIcon /></template>
      {{ tGen('base.grid.generation.openModelSettings') }}
    </BaseButton>
  </div>

  <div
    v-if="activeBatch && activeBatch.stats.isStopping"
    class="base-grid-gen__sample-card"
    role="status"
    data-generation-rollout-stopping="true"
  >
    <p class="base-grid-gen__hint">
      {{ tGen('base.grid.generation.barStopping', { count: activeBatch.progress.inFlightCount }) }}
    </p>
  </div>

  <div
    v-else-if="
      activeBatch && activeBatch.isSample && !activeBatch.stats.isRunning && activeBatch.stats.total > 0
    "
    class="base-grid-gen__sample-card"
    data-generation-sample-summary="true"
  >
    <div class="base-grid-gen__sample-title">
      {{
        tGen('base.grid.generation.samplePreviewTitle', {
          done: activeBatch.stats.completed,
          total: activeBatch.stats.total,
        })
      }}
    </div>
    <p class="base-grid-gen__hint">{{ tGen('base.grid.generation.samplePreviewHint') }}</p>
  </div>

  <div class="base-grid-gen__field">
    <span class="base-grid-gen__label">{{ tGen('base.grid.generation.scopeLabel') }}</span>
    <div class="base-grid-gen__radio-col">
      <CustomRadio
        :model-value="scopeKind"
        value="empty"
        name="gen-rollout-scope"
        data-generation-scope="empty"
        @update:model-value="emit('update:scopeKind', $event)"
      >
        {{ tGen('base.grid.generation.scopeEmpty') }}
      </CustomRadio>
      <CustomRadio
        :model-value="scopeKind"
        value="selected"
        name="gen-rollout-scope"
        :disabled="selectedRowCount === 0"
        data-generation-scope="selected"
        @update:model-value="emit('update:scopeKind', $event)"
      >
        {{ tGen('base.grid.generation.scopeSelected', { count: selectedRowCount }) }}
      </CustomRadio>
      <CustomRadio
        :model-value="scopeKind"
        value="all"
        name="gen-rollout-scope"
        data-generation-scope="all"
        @update:model-value="emit('update:scopeKind', $event)"
      >
        {{ tGen('base.grid.generation.scopeAll') }}
      </CustomRadio>
      <CustomRadio
        :model-value="scopeKind"
        value="stale"
        name="gen-rollout-scope"
        :disabled="staleCount === 0"
        data-generation-scope="stale"
        @update:model-value="emit('update:scopeKind', $event)"
      >
        {{ tGen('base.grid.generation.scopeStale', { count: staleCount }) }}
      </CustomRadio>
    </div>
  </div>

  <p class="base-grid-gen__estimate" data-generation-estimate="true">
    {{ tGen('base.grid.generation.estimatedRows', { count: scopeEstimate.count }) }}
  </p>

  <p
    v-if="scopeEstimate.exceedsBatchLimit"
    class="base-grid-gen__warning"
    role="status"
    data-generation-over-limit="true"
  >
    {{
      tGen('base.grid.generation.overBatchLimitNotice', {
        count: scopeEstimate.count,
        limit: GENERATION_SINGLE_BATCH_LIMIT,
      })
    }}
  </p>

  <div class="base-grid-gen__field">
    <span class="base-grid-gen__label">{{ tGen('base.grid.generation.sampleSectionLabel') }}</span>
    <div class="base-grid-gen__radio-row">
      <CustomRadio
        :model-value="sampleMode"
        value="default"
        name="gen-run-sample"
        @update:model-value="emit('update:sampleMode', $event)"
      >
        {{ tGen('base.grid.generation.sampleCount', { count: defaultSampleCount }) }}
      </CustomRadio>
      <CustomRadio
        :model-value="sampleMode"
        value="one"
        name="gen-run-sample"
        @update:model-value="emit('update:sampleMode', $event)"
      >
        {{ tGen('base.grid.generation.sampleOne') }}
      </CustomRadio>
    </div>
  </div>
</template>
