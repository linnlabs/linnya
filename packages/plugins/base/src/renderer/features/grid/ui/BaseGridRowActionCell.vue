<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { IconButton } from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridHumanTaskActionKind, BaseGridTaskRowState } from '../definitions/taskTypes';
import BaseGridTaskRowCell from './BaseGridTaskRowCell.vue';

const props = withDefaults(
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
    isRowActive: boolean;
    isMenuOpen: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  taskAction: [kind: BaseGridHumanTaskActionKind, anchorEl: HTMLElement | null];
  openRowMenu: [anchorEl: HTMLElement | null];
}>();

function onMoreClick(event: MouseEvent): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  emit('openRowMenu', trigger);
}
</script>

<template>
  <div
    v-if="addColumnWidth > 0"
    class="base-grid__cell base-grid__cell--row-end"
    :class="{
      'base-grid__cell--row-end-with-task': hasTaskPort && taskColumnWidth > 0,
      'base-grid__cell--row-actions-visible': isMenuOpen,
    }"
    role="gridcell"
    :aria-colindex="colIndex"
    data-row-end-cell="true"
    :style="{ width: `${addColumnWidth}px` }"
  >
    <span
      v-if="record"
      class="base-grid__row-actions"
      @mousedown.stop
      @dblclick.stop
    >
      <IconButton
        size="xs"
        variant="ghost"
        :active="isMenuOpen"
        :label="formatGridMessage(props.translate, 'base.grid.row.moreActionsAria')"
        aria-haspopup="menu"
        :aria-expanded="isMenuOpen"
        data-row-action="more"
        :data-row-id="record.rowId"
        @click.stop="onMoreClick"
      >
        <MoreIcon />
      </IconButton>
    </span>
  </div>

  <div
    v-if="hasTaskPort && taskColumnWidth > 0"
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
