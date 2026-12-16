<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { IconButton } from '@linnya/renderer-ui';
import { SidebarIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import { formatGridMessage, type GridMessageKey, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRowHeight, BaseGridTableSource } from '../definitions/gridTypes';
import {
  shouldUseMultilineEditor,
  type GridEditCommitReason,
  type GridEditSession,
} from '../functions/cellEditors';
import { useAgentReviewMarker } from '../../agentReview';
import type { GenerationCellState, GenerationKind } from '../functions/gridGeneration';
import type { GridNormalizedBounds } from '../functions/gridSelection';
import BaseGridCellDisplay from './BaseGridCellDisplay.vue';
import BaseGridCellEditor from './BaseGridCellEditor.vue';
import BaseGridCellSourceBadge from './BaseGridCellSourceBadge.vue';
import BaseGridGenerationCellBadge from './BaseGridGenerationCellBadge.vue';

const props = defineProps<{
  rowIndex: number;
  colIndex: number;
  isTitleColumn: boolean;
  isLastFrozen: boolean;
  record: BaseWindowRow | undefined;
  column: BaseGridColumn;
  registration: GridCellEditorRegistration;
  width: number;
  stickyLeft: number;
  rowHeight: BaseGridRowHeight;
  maxEditorHeight: number;
  openUpward: boolean;
  table: BaseGridTableSource;
  editSession: GridEditSession | null;
  isEditing: boolean;
  activeEditErrorMessage: string | null;
  showExpandButton: boolean;
  isActive: boolean;
  isSelected: boolean;
  isRowChecked?: boolean;
  selectionBounds?: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  fillPreviewBounds?: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  isFillPreview: boolean;
  isImageDropTarget?: boolean;
  showFillHandle: boolean;
  issueMessage: string | null;
  plainText: string;
  isRichDisplay: boolean;
  generationBadge?: GenerationCellState | null;
  hasGenerationPort?: boolean;
  isGenerationColumnActive?: boolean;
  isHoveredOrActive?: boolean;
  insertIndicatorSide?: 'left' | 'right' | null;
  translate: GridTranslateFn;
}>();

const emit = defineEmits<{
  'update:draft': [value: string];
  commit: [reason: GridEditCommitReason];
  cancel: [];
  resolveConflictUseMine: [];
  resolveConflictUseLatest: [];
  blurOutside: [event: FocusEvent];
  openConflictRecord: [];
  openRowDetail: [rowIndex: number, rowId: string];
  fillHandleMouseDown: [event: MouseEvent];
  retryGeneration: [columnId: string, rowId: string];
  regenerateCell: [columnId: string, rowId: string];
  openModelSettings: [kind: GenerationKind];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const reviewMarker = useAgentReviewMarker();
const writtenAt = computed(() => !props.isEditing && props.record
  ? reviewMarker(props.record.rowId, props.column.id)
  : undefined
);
const sourceDescriptionId = computed(() =>
  writtenAt.value !== undefined && props.record
    ? `base-grid-src-${props.record.rowId}-${props.column.id}`
    : undefined
);

const issueDescriptionId = computed(() =>
  props.issueMessage
    ? `base-grid-issue-${props.record?.rowId ?? props.rowIndex}-${props.column.id}`
    : undefined
);

const describedByIds = computed(() => {
  const ids = [sourceDescriptionId.value, issueDescriptionId.value].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
});
const isPopoverEditing = computed(() =>
  Boolean(
    props.editSession &&
      props.editSession.interactionMode === 'popover' &&
      props.record?.rowId === props.editSession.rowId &&
      props.editSession.columnId === props.column.id
  )
);
</script>

<template>
  <div
    class="base-grid__cell base-grid__cell--frozen-left"
    :class="{
      'base-grid__cell--title': isTitleColumn,
      'base-grid__cell--frozen-last': isLastFrozen,
      'base-grid__cell--numeric': registration.numeric,
      'base-grid__cell--pending': !record,
      'base-grid__cell--editing': isEditing,
      'base-grid__cell--popover-editing': isPopoverEditing,
      'base-grid__cell--row-checked': Boolean(isRowChecked),
    }"
    role="gridcell"
    :aria-colindex="colIndex + 1"
    :aria-describedby="describedByIds"
    :aria-invalid="issueMessage ? 'true' : undefined"
    :tabindex="isActive ? 0 : -1"
    :aria-selected="isSelected ? 'true' : 'false'"
    :aria-readonly="!registration.editable || column.readonly ? 'true' : undefined"
    :data-row-index="rowIndex"
    :data-row-id="record?.rowId"
    :data-column-id="column.id"
    data-frozen="true"
    :data-frozen-last="isLastFrozen ? 'true' : undefined"
    :data-insert-side="insertIndicatorSide ?? undefined"
    :data-active="isActive ? 'true' : undefined"
    :data-popover-editing="isPopoverEditing ? 'true' : undefined"
    :data-selected="isSelected ? 'true' : undefined"
    :data-sel-top="isSelected && selectionBounds && rowIndex === selectionBounds.startRow ? 'true' : undefined"
    :data-sel-right="isSelected && selectionBounds && colIndex === selectionBounds.endCol ? 'true' : undefined"
    :data-sel-bottom="isSelected && selectionBounds && rowIndex === selectionBounds.endRow ? 'true' : undefined"
    :data-sel-left="isSelected && selectionBounds && colIndex === selectionBounds.startCol ? 'true' : undefined"
    :data-fill-handle-cell="showFillHandle ? 'true' : undefined"
    :data-fill-preview="isFillPreview ? 'true' : undefined"
    :data-fill-preview-top="
      isFillPreview && fillPreviewBounds && rowIndex === fillPreviewBounds.startRow ? 'true' : undefined
    "
    :data-fill-preview-right="
      isFillPreview && fillPreviewBounds && colIndex === fillPreviewBounds.endCol ? 'true' : undefined
    "
    :data-fill-preview-bottom="
      isFillPreview && fillPreviewBounds && rowIndex === fillPreviewBounds.endRow ? 'true' : undefined
    "
    :data-fill-preview-left="
      isFillPreview && fillPreviewBounds && colIndex === fillPreviewBounds.startCol ? 'true' : undefined
    "
    :data-image-drop-active="isImageDropTarget ? 'true' : undefined"
    :data-issue="issueMessage ? 'true' : undefined"
    :data-text-single-line="
      column.type === 'text' && column.settings?.multiline === false
        ? 'true'
        : undefined
    "
    :style="{ width: `${width}px`, left: `${stickyLeft}px` }"
  >
    <BaseGridCellEditor
      v-if="editSession && isEditing"
      :draft="editSession.draft"
      :input-mode="registration.inputMode"
      :align="registration.align"
      :error-message="activeEditErrorMessage"
      :conflict="editSession.conflict"
      :has-unique-conflict="Boolean(editSession.uniqueConflict)"
      :submitting="editSession.submitting"
      :field-label="column.label"
      :translate="translate"
      :multiline="
        shouldUseMultilineEditor({
          registration,
          columnMultiline: column.settings?.multiline,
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
      @open-conflict-record="emit('openConflictRecord')"
    />
    <span v-else-if="isTitleColumn" class="base-grid__title-content">
      <BaseGridCellDisplay
        v-if="record && isRichDisplay"
        :column="column"
        :registration="registration"
        :value="record.cells[column.id]"
        :presentation="record.presentation?.[column.id]"
        :readonly="Boolean(column.readonly)"
        :can-choose-image="Boolean(table.pickImageAssets || table.listProjectImageAssets)"
        :resolve-asset-url="table.resolveAssetUrl"
        :open-external-url="table.openExternalUrl"
        :translate="translate"
      />
      <span v-else-if="rowHeight > 36 && !registration.numeric" class="base-grid__cell-clamp">
        {{ plainText }}
      </span>
      <template v-else>{{ plainText }}</template>
    </span>
    <BaseGridCellDisplay
      v-else-if="record && isRichDisplay"
      :column="column"
      :registration="registration"
      :value="record.cells[column.id]"
      :presentation="record.presentation?.[column.id]"
      :readonly="Boolean(column.readonly)"
      :can-choose-image="Boolean(table.pickImageAssets || table.listProjectImageAssets)"
      :resolve-asset-url="table.resolveAssetUrl"
      :open-external-url="table.openExternalUrl"
      :translate="translate"
    />
    <span v-else-if="rowHeight > 36 && !registration.numeric" class="base-grid__cell-clamp">
      {{ plainText }}
    </span>
    <span v-else class="base-grid__cell-plain">{{ plainText }}</span>
    <BaseGridGenerationCellBadge
      v-if="generationBadge && record"
      :state="generationBadge"
      :can-regenerate="Boolean(hasGenerationPort)"
      :retry-disabled="Boolean(isGenerationColumnActive)"
      :show-hover-action="Boolean(isHoveredOrActive)"
      :translate="translate"
      @retry="emit('retryGeneration', column.id, record.rowId)"
      @regenerate="emit('regenerateCell', column.id, record.rowId)"
      @open-model-settings="emit('openModelSettings', $event)"
    />
    <BaseGridCellSourceBadge
      v-else-if="writtenAt !== undefined"
      :written-at="writtenAt"
      :description-id="sourceDescriptionId"
      :translate="translate"
    />
    <span
      v-if="isTitleColumn && record && !isEditing"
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
        <!-- 详情在右侧栏打开，用右侧栏图标；全屏图标只留给详情里的“放大查看”。 -->
        <SidebarIcon class="base-grid__right-pane-icon" />
      </IconButton>
    </span>
    <span v-if="issueMessage" :id="issueDescriptionId" class="base-grid__sr-only">
      {{ issueMessage }}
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
