<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridHumanTaskActionKind, BaseGridTaskRowState } from '../definitions/taskTypes';
import BaseGridTaskRowCell from './BaseGridTaskRowCell.vue';

withDefaults(
  defineProps<{
    colIndex: number;
    addColumnWidth: number;
    taskColumnWidth: number;
    isSticky: boolean;
    record: BaseWindowRow | undefined;
    hasTaskPort: boolean;
    taskState: BaseGridTaskRowState | null;
    taskBusy: boolean;
    showTaskActions: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  taskAction: [kind: BaseGridHumanTaskActionKind, anchorEl: HTMLElement | null];
}>();
</script>

<template>
  <template v-if="hasTaskPort && taskColumnWidth > 0">
    <div
      v-if="addColumnWidth > 0"
      class="base-grid__cell base-grid__cell--add-spacer"
      aria-hidden="true"
      :style="{ width: `${addColumnWidth}px` }"
    />

    <div
      class="base-grid__cell base-grid__cell--task-end"
      :class="{
        'base-grid__cell--row-actions-visible': showTaskActions,
      }"
      role="gridcell"
      :aria-colindex="colIndex + 1"
      :data-task-column-sticky="String(isSticky)"
      :style="{ width: `${taskColumnWidth}px` }"
    >
      <BaseGridTaskRowCell
        v-if="record && taskState"
        :state="taskState"
        :busy="taskBusy"
        :show-actions="showTaskActions"
        :translate="translate"
        @action="(kind, anchorEl) => emit('taskAction', kind, anchorEl)"
      />
    </div>
  </template>
</template>
