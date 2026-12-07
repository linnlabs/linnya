<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { LoadingIcon, RefreshIcon, SettingsIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import {
  defaultGenerationTranslate,
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { GenerationCellState, GenerationKind } from '../functions/gridGeneration';
import { formatGenerationFailureReason } from '../functions/gridGenerationPrompt';

const props = withDefaults(
  defineProps<{
    state: GenerationCellState;
    canRegenerate: boolean;
    showHoverAction: boolean;
    retryDisabled?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    retryDisabled: false,
    translate: defaultGenerationTranslate,
  }
);

const emit = defineEmits<{
  retry: [];
  regenerate: [];
  openModelSettings: [kind: GenerationKind];
}>();

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const formattedFailure = computed(() => {
  if (props.state.kind !== 'failed') return null;
  return formatGenerationFailureReason(
    { code: props.state.reason, message: props.state.message },
    props.translate
  );
});
</script>

<template>
  <span
    v-if="state.kind === 'queued' || state.kind === 'running'"
    class="base-grid-gen__cell-pill base-grid-gen__cell-pill--running"
    :data-generation-cell-state="state.kind"
  >
    <LoadingIcon v-if="state.kind === 'running'" class="base-grid-gen__cell-spinner" />
    <span>
      {{
        state.kind === 'running'
          ? tGen('base.grid.generation.cellRunning')
          : tGen('base.grid.generation.cellQueued')
      }}
    </span>
  </span>

  <span
    v-else-if="state.kind === 'failed'"
    class="base-grid-gen__cell-pill base-grid-gen__cell-pill--failed"
    data-generation-cell-state="failed"
    :title="formattedFailure?.tooltip ?? state.reason"
    :data-linnya-tooltip="formattedFailure?.tooltip ?? state.reason"
  >
    <span class="base-grid-gen__cell-reason">
      {{ formattedFailure?.text ?? tGen('base.grid.generation.cellFailed') }}
    </span>
    <IconButton
      v-if="state.modelMissingKind"
      size="xs"
      variant="ghost"
      :label="tGen('base.grid.generation.openModelSettings')"
      data-generation-cell-configure="true"
      @mousedown.stop.prevent
      @click.stop="emit('openModelSettings', state.modelMissingKind)"
    >
      <SettingsIcon />
    </IconButton>
    <IconButton
      size="xs"
      variant="ghost"
      :disabled="retryDisabled"
      :label="tGen('base.grid.generation.cellRetry')"
      data-generation-cell-retry="true"
      @mousedown.stop.prevent
      @click.stop="emit('retry')"
    >
      <RefreshIcon />
    </IconButton>
  </span>

  <span
    v-else-if="state.kind === 'stale'"
    class="base-grid-gen__cell-pill base-grid-gen__cell-pill--stale"
    data-generation-cell-state="stale"
  >
    <span>
      {{
        state.inputsChanged
          ? tGen('base.grid.generation.cellStaleInputs')
          : tGen('base.grid.generation.cellStaleSettings')
      }}
    </span>
    <IconButton
      v-if="canRegenerate && showHoverAction"
      size="xs"
      variant="ghost"
      :label="tGen('base.grid.generation.cellRegenerateAria')"
      data-generation-cell-regenerate="true"
      @mousedown.stop.prevent
      @click.stop="emit('regenerate')"
    >
      <RefreshIcon />
    </IconButton>
  </span>

  <span
    v-else-if="state.kind === 'manual_override'"
    class="base-grid-gen__cell-pill base-grid-gen__cell-pill--manual"
    data-generation-cell-state="manual_override"
    :title="tGen('base.grid.generation.cellManualOverrideHint')"
    :data-linnya-tooltip="tGen('base.grid.generation.cellManualOverrideHint')"
  >
    <span>{{ tGen('base.grid.generation.cellManualOverride') }}</span>
    <IconButton
      v-if="canRegenerate && showHoverAction"
      size="xs"
      variant="ghost"
      :label="tGen('base.grid.generation.cellRegenerateAria')"
      data-generation-cell-regenerate="true"
      @mousedown.stop.prevent
      @click.stop="emit('regenerate')"
    >
      <RefreshIcon />
    </IconButton>
  </span>

  <span
    v-else-if="canRegenerate && showHoverAction"
    class="base-grid-gen__cell-action"
    data-generation-cell-state="idle"
  >
    <IconButton
      size="xs"
      variant="ghost"
      :label="tGen('base.grid.generation.cellRegenerateAria')"
      data-generation-cell-regenerate="true"
      @mousedown.stop.prevent
      @click.stop="emit('regenerate')"
    >
      <RefreshIcon />
    </IconButton>
  </span>
</template>
