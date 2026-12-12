<script setup lang="ts">
import { BaseButton, IconButton, NotificationBar } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { computed, shallowRef } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import { formatTaskMessage } from '../definitions/taskMessages';
import type { GridInvalidReferenceNotice } from '../functions/gridColumnMenu';
import type { GenerationKind } from '../functions/gridGeneration';
import type { ActiveGenerationBatch } from '../orchestration/useGridGeneration';
import type { GridTaskNotice } from '../orchestration/useGridTasks';
import { useFloatingNoticeLift } from '../orchestration/useFloatingNoticeLift';
import BaseGridGenerationBar from './BaseGridGenerationBar.vue';

export interface GridStatusBannerModel {
  readonly isError: boolean;
  readonly kind?: 'delete-column' | 'delete-rows' | 'task-notice' | 'file-pending';
  readonly text: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly secondaryLabel?: string;
  readonly onSecondaryAction?: () => void;
  readonly dismissOnly?: boolean;
}

const props = defineProps<{
  invalidReferenceNotices: readonly GridInvalidReferenceNotice[];
  statusBanner: GridStatusBannerModel | null;
  generationBatch?: ActiveGenerationBatch | null;
  generationBatches?: readonly ActiveGenerationBatch[];
  taskNotice?: GridTaskNotice | null;
  translate?: GridTranslateFn;
  /** 网格底部浮层（如 Agent 审阅条）；提示条与它放不开时抬到它上方。 */
  bottomOverlay?: HTMLElement | null;
}>();

const noticeLayer = shallowRef<HTMLElement | null>(null);
useFloatingNoticeLift({ review: () => props.bottomOverlay ?? null, layer: () => noticeLayer.value });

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

const floatingNotice = computed<GridStatusBannerModel | null>(() => {
  if (props.taskNotice) {
    return {
      isError: props.taskNotice.isError,
      kind: 'task-notice',
      text: props.taskNotice.text,
      actionLabel: formatTaskMessage(props.translate, 'base.grid.task.clearNoticeAria'),
      onAction: () => emit('clearTaskNotice'),
      dismissOnly: true,
    };
  }
  return props.statusBanner;
});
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
  <!-- 不占表格布局流：固定在表格底部浮层容器内，避免提示条出现/消失时推挤行位置。 -->
  <div
    ref="noticeLayer"
    class="base-grid__floating-notice-layer"
    :data-task-notice-banner="floatingNotice?.kind === 'task-notice' ? 'true' : undefined"
    :data-delete-undo-notice="
      floatingNotice?.kind === 'delete-column' || floatingNotice?.kind === 'delete-rows'
        ? floatingNotice.kind
        : undefined
    "
    :data-grid-status-error="floatingNotice?.isError ? 'true' : undefined"
  >
    <NotificationBar
      :visible="Boolean(floatingNotice)"
      :message="floatingNotice?.text ?? ''"
      :type="floatingNotice?.isError ? 'error' : 'info'"
      position="container"
      :right="16"
    >
      <template #actions>
        <BaseButton
          v-if="floatingNotice && !floatingNotice.dismissOnly"
          variant="plain"
          :tone="floatingNotice.isError ? 'danger' : 'accent'"
          size="sm"
          :data-grid-notice-action="floatingNotice.kind ?? 'action'"
          @click="floatingNotice.onAction"
        >
          {{ floatingNotice.actionLabel }}
        </BaseButton>
        <IconButton
          v-if="floatingNotice && floatingNotice.dismissOnly"
          size="xs"
          variant="ghost"
          :label="floatingNotice.actionLabel"
          data-grid-notice-dismiss="true"
          @click="floatingNotice.onAction"
        >
          <CloseIcon />
        </IconButton>
        <IconButton
          v-else-if="floatingNotice?.secondaryLabel && floatingNotice.onSecondaryAction"
          size="xs"
          variant="ghost"
          :label="floatingNotice.secondaryLabel"
          data-grid-notice-dismiss="true"
          @click="floatingNotice.onSecondaryAction"
        >
          <CloseIcon />
        </IconButton>
      </template>
    </NotificationBar>
  </div>
</template>
