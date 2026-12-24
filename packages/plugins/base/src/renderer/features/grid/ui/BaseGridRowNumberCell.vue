<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { CustomCheckbox } from '@linnya/renderer-ui';
import { DragHandleIcon } from '@linnya/renderer-ui/icons';
import {
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';

const props = defineProps<{
  rowIndex: number;
  rowNumber: number;
  record: BaseWindowRow | undefined;
  width: number;
  isLastFrozen?: boolean;
  isRowChecked: boolean;
  isEditing: boolean;
  hasRowReorderPort: boolean;
  rowReorderAllowed: boolean;
  isMenuOpen: boolean;
  translate: GridTranslateFn;
}>();

const emit = defineEmits<{
  toggleRowSelect: [rowIndex: number, rowId: string, shiftKey: boolean];
  handleClick: [rowIndex: number, record: BaseWindowRow, anchorEl: HTMLElement | null];
}>();

// 与表头全选框共用表格作用域的 14px 勾选框尺寸（样式见 baseGrid.css）。
const ROW_SELECT_CLASS_NAMES = Object.freeze({
  item: 'base-grid__select-item',
  indicator: 'base-grid__select-box',
  checkIcon: 'base-grid__select-check',
});

let pendingShiftKey = false;

function captureSelectModifier(event: MouseEvent): void {
  if (event.shiftKey) {
    pendingShiftKey = true;
  }
}

function handleRowCheckboxChange(): void {
  const rowId = props.record?.rowId;
  const shiftKey = pendingShiftKey;
  pendingShiftKey = false;
  if (!rowId) return;
  emit('toggleRowSelect', props.rowIndex, rowId, shiftKey);
}

function onHandleClick(event: MouseEvent): void {
  if (!props.record) return;
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  emit('handleClick', props.rowIndex, props.record, target);
}

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    class="base-grid__cell base-grid__cell--row-number"
    :class="{
      'base-grid__cell--frozen-last': isLastFrozen,
      'base-grid__cell--row-number-checked': isRowChecked,
      'base-grid__cell--row-number-menu-open': isMenuOpen,
    }"
    :data-row-index="rowIndex"
    :data-row-id="record?.rowId"
    :data-frozen-last="isLastFrozen ? 'true' : undefined"
    data-row-number-cell="true"
    :style="{ width: `${width}px` }"
  >
    <button
      v-if="record && !isEditing"
      type="button"
      class="base-grid__row-drag-handle"
      :class="{
        'base-grid__row-drag-handle--reorder-disabled': hasRowReorderPort && !rowReorderAllowed,
      }"
      data-row-drag-handle="true"
      data-row-action="handle"
      :data-row-index="rowIndex"
      :data-row-id="record.rowId"
      aria-haspopup="menu"
      :aria-expanded="isMenuOpen"
      :aria-label="tGrid('base.grid.row.handleMenuAria')"
      @click.stop="onHandleClick"
      @dblclick.stop
    >
      <DragHandleIcon class="base-grid__row-drag-icon" />
    </button>
    <span class="base-grid__row-number-index" data-row-number-index="true">
      {{ rowNumber }}
    </span>
    <span
      v-if="record && !isEditing"
      class="base-grid__row-select"
      :class="{
        'base-grid__row-select--visible': isRowChecked,
      }"
      @mousedown.stop.capture="captureSelectModifier"
      @click.stop.capture="captureSelectModifier"
      @dblclick.stop
    >
      <CustomCheckbox
        :model-value="isRowChecked"
        :class-names="ROW_SELECT_CLASS_NAMES"
        :aria-label="tGrid('base.grid.row.selectAria')"
        data-row-select-checkbox="true"
        :data-row-id="record.rowId"
        @update:model-value="handleRowCheckboxChange"
      />
    </span>
  </div>
</template>
