<script setup lang="ts">
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import type { BaseWindowRow } from '@plugin/base/shared';
import { CustomCheckbox, IconButton } from '@linnya/renderer-ui';
import { FullscreenIcon } from '@linnya/renderer-ui/icons';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRowHeight, BaseGridTableSource } from '../definitions/gridTypes';
import {
  shouldUseMultilineEditor,
  type GridEditCommitReason,
  type GridEditSession,
} from '../functions/cellEditors';
import BaseGridCellDisplay from './BaseGridCellDisplay.vue';
import BaseGridCellEditor from './BaseGridCellEditor.vue';
import BaseGridCellSourceBadge from './BaseGridCellSourceBadge.vue';

const props = defineProps<{
  rowIndex: number;
  record: BaseWindowRow | undefined;
  column: BaseGridColumn;
  registration: GridCellEditorRegistration;
  width: number;
  rowHeight: BaseGridRowHeight;
  maxEditorHeight: number;
  openUpward: boolean;
  table: BaseGridTableSource;
  editSession: GridEditSession | null;
  isEditing: boolean;
  activeEditErrorMessage: string | null;
  hasRowReorderPort: boolean;
  rowReorderAllowed: boolean;
  rowReorderReason: string | null;
  showDragHandle: boolean;
  showExpandButton: boolean;
  hoveredSource: SemanticRecordCellSource | null;
  isActive: boolean;
  isSelected: boolean;
  isRowChecked?: boolean;
  hasRowSelection?: boolean;
  isFillPreview: boolean;
  showFillHandle: boolean;
  issueMessage: string | null;
  plainText: string;
  isRichDisplay: boolean;
  translate: GridTranslateFn;
}>();

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
  openRowDetail: [rowIndex: number, rowId: string];
  toggleRowSelect: [rowIndex: number, rowId: string, shiftKey: boolean];
  fillHandleMouseDown: [event: MouseEvent];
}>();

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

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    class="base-grid__cell base-grid__cell--frozen-left"
    :class="{
      'base-grid__cell--numeric': registration.numeric,
      'base-grid__cell--pending': !record,
      'base-grid__cell--editing': isEditing,
      'base-grid__cell--with-row-drag': hasRowReorderPort,
      'base-grid__cell--with-row-select': Boolean(record),
      'base-grid__cell--row-checked': Boolean(isRowChecked),
    }"
    role="gridcell"
    aria-colindex="1"
    :tabindex="isActive ? 0 : -1"
    :aria-selected="isSelected ? 'true' : 'false'"
    :aria-readonly="!registration.editable || column.readonly ? 'true' : undefined"
    :data-row-index="rowIndex"
    :data-row-id="record?.rowId"
    :data-column-id="column.id"
    :data-active="isActive ? 'true' : undefined"
    :data-selected="isSelected ? 'true' : undefined"
    :data-fill-preview="isFillPreview ? 'true' : undefined"
    :data-issue="issueMessage ? 'true' : undefined"
    :data-text-single-line="
      column.type === 'text' && (column.settings?.multiline ?? column.multiline) === false
        ? 'true'
        : undefined
    "
    :title="issueMessage ?? undefined"
    :style="{ width: `${width}px` }"
  >
    <span
      v-if="showDragHandle"
      class="base-grid__row-drag-handle"
      data-row-drag-handle="true"
      :data-row-index="rowIndex"
      :data-disabled="!rowReorderAllowed ? 'true' : undefined"
      :aria-disabled="!rowReorderAllowed ? 'true' : undefined"
      :title="rowReorderReason ?? tGrid('base.grid.row.dragHandleTitle')"
    />
    <span
      v-if="record && !isEditing"
      class="base-grid__row-select"
      :class="{
        'base-grid__row-select--visible': Boolean(isRowChecked || hasRowSelection),
      }"
      @mousedown.stop.capture="captureSelectModifier"
      @click.stop.capture="captureSelectModifier"
      @dblclick.stop
    >
      <CustomCheckbox
        :model-value="Boolean(isRowChecked)"
        :aria-label="tGrid('base.grid.row.selectAria')"
        data-row-select-checkbox="true"
        :data-row-id="record.rowId"
        @update:model-value="handleRowCheckboxChange"
      />
    </span>
    <BaseGridCellEditor
      v-if="editSession && isEditing"
      :draft="editSession.draft"
      :input-mode="registration.inputMode"
      :align="registration.align"
      :error-message="activeEditErrorMessage"
      :conflict="editSession.conflict"
      :submitting="editSession.submitting"
      :field-label="column.label"
      :translate="translate"
      :multiline="
        shouldUseMultilineEditor({
          registration,
          columnMultiline: column.settings?.multiline ?? column.multiline,
          rowHeight,
          draft: editSession.draft,
        })
      "
      :row-height="rowHeight"
      :max-editor-height="maxEditorHeight"
      :open-upward="openUpward"
      @update:draft="emit('update:draft', $event)"
      @commit="emit('commit', $event)"
      @cancel="emit('cancel')"
      @resolve-conflict-use-mine="emit('resolveConflictUseMine')"
      @resolve-conflict-use-latest="emit('resolveConflictUseLatest')"
      @blur-outside="emit('blurOutside', $event)"
    />
    <BaseGridCellDisplay
      v-else-if="record && isRichDisplay"
      :column="column"
      :registration="registration"
      :value="record.cells[column.id]"
      :presentation-text="record.presentation?.[column.id]?.text"
      :readonly="Boolean(column.readonly)"
      :resolve-asset-url="table.resolveAssetUrl"
      :open-external-url="table.openExternalUrl"
      :translate="translate"
    />
    <span v-else-if="rowHeight > 36 && !registration.numeric" class="base-grid__cell-clamp">
      {{ plainText }}
    </span>
    <template v-else>{{ plainText }}</template>
    <BaseGridCellSourceBadge
      v-if="hoveredSource"
      :source="hoveredSource"
      :with-expand="showExpandButton"
      :translate="translate"
    />
    <span
      v-if="showExpandButton && record"
      class="base-grid__row-expand"
      @mousedown.stop
      @dblclick.stop
    >
      <IconButton
        size="xs"
        variant="ghost"
        :label="tGrid('base.grid.row.expandDetailAria')"
        data-row-action="expand-detail"
        :data-row-id="record.rowId"
        @click.stop="emit('openRowDetail', rowIndex, record.rowId)"
      >
        <FullscreenIcon />
      </IconButton>
    </span>
    <div
      v-if="showFillHandle"
      class="base-grid__fill-handle"
      data-fill-handle="true"
      role="presentation"
      @mousedown.stop.prevent="emit('fillHandleMouseDown', $event)"
    />
  </div>
</template>
