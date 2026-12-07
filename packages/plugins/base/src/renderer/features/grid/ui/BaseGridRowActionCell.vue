<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { IconButton } from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridTaskActionKind, BaseGridTaskRowState } from '../definitions/taskTypes';
import BaseGridTaskRowCell from './BaseGridTaskRowCell.vue';

const props = withDefaults(
  defineProps<{
    colIndex: number;
    width: number;
    record: BaseWindowRow | undefined;
    hasTaskPort: boolean;
    taskState: BaseGridTaskRowState | null;
    taskBusy: boolean;
    canInsertRows: boolean;
    canDeleteRows: boolean;
    isRowActive: boolean;
    deleteLabel: string;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  taskAction: [kind: BaseGridTaskActionKind];
  insertBelow: [];
  deleteSelected: [];
}>();
</script>

<template>
  <div
    class="base-grid__cell base-grid__cell--frozen-right"
    role="gridcell"
    :aria-colindex="colIndex"
    :style="{ width: `${width}px` }"
  >
    <BaseGridTaskRowCell
      v-if="hasTaskPort && record && taskState"
      :state="taskState"
      :busy="taskBusy"
      :translate="translate"
      @action="emit('taskAction', $event)"
    />
    <span
      v-else-if="!hasTaskPort && (canInsertRows || canDeleteRows) && isRowActive"
      class="base-grid__row-actions"
      @mousedown.stop
    >
      <IconButton
        v-if="canInsertRows"
        size="xs"
        variant="ghost"
        :label="formatGridMessage(props.translate, 'base.grid.row.insertBelowAria')"
        data-row-action="insert-below"
        @click.stop="emit('insertBelow')"
      >
        <AddIcon />
      </IconButton>
      <IconButton
        v-if="canDeleteRows"
        size="xs"
        variant="ghost"
        tone="danger"
        :label="deleteLabel"
        data-row-action="delete-selected"
        @click.stop="emit('deleteSelected')"
      >
        <DeleteIcon />
      </IconButton>
    </span>
  </div>
</template>
