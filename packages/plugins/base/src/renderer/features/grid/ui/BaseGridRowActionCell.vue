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
    width: number;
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
    class="base-grid__cell"
    :class="[
      isSticky ? 'base-grid__cell--frozen-right' : 'base-grid__cell--task-end',
      {
        'base-grid__cell--row-actions-visible': (hasTaskPort && showTaskActions) || isMenuOpen,
      },
    ]"
    role="gridcell"
    :aria-colindex="colIndex"
    :data-task-column-sticky="hasTaskPort ? String(isSticky) : undefined"
    :style="{ width: `${width}px` }"
  >
    <BaseGridTaskRowCell
      v-if="hasTaskPort && record && taskState"
      :state="taskState"
      :busy="taskBusy"
      :show-actions="showTaskActions"
      :translate="translate"
      @action="(kind, anchorEl) => emit('taskAction', kind, anchorEl)"
    />
    <span
      v-if="record"
      class="base-grid__row-actions"
      :class="{ 'base-grid__row-actions--task': hasTaskPort }"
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
</template>
