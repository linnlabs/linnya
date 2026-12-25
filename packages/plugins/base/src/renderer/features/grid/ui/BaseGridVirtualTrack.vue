<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { IconButton } from '@linnya/renderer-ui';
import { SidebarIcon } from '@linnya/renderer-ui/icons';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import {
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRowHeight, BaseGridTableSource } from '../definitions/gridTypes';
import {
  shouldUseMultilineEditor,
  type GridEditCommitReason,
  type GridEditSession,
} from '../functions/cellEditors';
import { useAgentReviewMarker } from '../../agentReview';
import type { GenerationCellState, GenerationKind } from '../functions/gridGeneration';
import type { GridBatchCellIssue } from '../functions/gridPasteAndFill';
import type { GridNormalizedBounds } from '../functions/gridSelection';
import type { VirtualColumnEntry } from '../orchestration/useGridColumnLayout';
import BaseGridCellDisplay from './BaseGridCellDisplay.vue';
import BaseGridCellEditor from './BaseGridCellEditor.vue';
import BaseGridCellSourceBadge from './BaseGridCellSourceBadge.vue';
import BaseGridGenerationCellBadge from './BaseGridGenerationCellBadge.vue';

const props = defineProps<{
  rowIndex: number;
  record: BaseWindowRow | undefined;
  virtualColumns: readonly VirtualColumnEntry[];
  scrollableTotalWidth: number;
  rowHeight: BaseGridRowHeight;
  maxEditorHeight: number;
  openUpward: boolean;
  table: BaseGridTableSource;
  editSession: GridEditSession | null;
  activeEditErrorMessage: string | null;
  hasGenerationPort: boolean;
  translate: GridTranslateFn;
  isInlineEditingCell: (rowId: string | undefined, columnId: string) => boolean;
  isGridCellActive: (rowIndex: number, rowId: string | null, columnId: string) => boolean;
  isGridCellSelected: (
    rowIndex: number,
    rowId: string | null,
    columnId: string,
    columnIndex: number
  ) => boolean;
  selectionBounds?: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  fillPreviewBounds?: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  isCellInFillPreview: (rowIndex: number, columnIndex: number) => boolean;
  isCellImageDropTarget?: (rowIndex: number, columnId: string) => boolean;
  isFillHandleCell: (rowIndex: number, columnIndex: number) => boolean;
  getCellIssue: (
    rowIndex: number,
    rowId: string | null,
    columnId: string
  ) => GridBatchCellIssue | null | undefined;
  formatPlainCell: (
    record: BaseWindowRow | undefined,
    column: BaseGridColumn,
    registration: GridCellEditorRegistration,
    pendingPlaceholder: string
  ) => string;
  isRichCellDisplay: (registration: GridCellEditorRegistration, column: BaseGridColumn) => boolean;
  getVisibleGenerationBadge: (
    rowIndex: number,
    column: BaseGridColumn,
    record: BaseWindowRow | undefined
  ) => GenerationCellState | null;
  isGenerationColumnActive?: (columnId: string) => boolean;
  isCellHoveredOrActive: (rowIndex: number, columnId: string) => boolean;
  insertIndicator?: { readonly columnId: string; readonly side: 'left' | 'right' } | null;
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

const reviewMarker = useAgentReviewMarker();
function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
function getWrittenAt(column: BaseGridColumn) {
  const record = props.record;
  if (record && !props.isInlineEditingCell(record.rowId, column.id))
    return reviewMarker(record.rowId, column.id);
}

function getSourceDescriptionId(column: BaseGridColumn): string | undefined {
  if (!props.record || getWrittenAt(column) === undefined) return undefined;
  return `base-grid-src-${props.record.rowId}-${column.id}`;
}

function getIssueDescriptionId(column: BaseGridColumn): string | undefined {
  const issue = props.getCellIssue(props.rowIndex, props.record?.rowId ?? null, column.id);
  if (!issue) return undefined;
  return `base-grid-issue-${props.record?.rowId ?? props.rowIndex}-${column.id}`;
}

function getDescribedByIds(column: BaseGridColumn): string | undefined {
  const ids = [getSourceDescriptionId(column), getIssueDescriptionId(column)].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}
function isPopoverEditingCell(columnId: string): boolean {
  const session = props.editSession;
  return Boolean(
    session &&
      session.interactionMode === 'popover' &&
      props.record?.rowId === session.rowId &&
      session.columnId === columnId
  );
}

function hasRectEdge(
  bounds: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null | undefined,
  colIndex: number,
  edge: 'top' | 'right' | 'bottom' | 'left'
): 'true' | undefined {
  if (!bounds) return undefined;
  if (
    props.rowIndex < bounds.startRow ||
    props.rowIndex > bounds.endRow ||
    colIndex < bounds.startCol ||
    colIndex > bounds.endCol
  ) {
    return undefined;
  }
  if (edge === 'top') return props.rowIndex === bounds.startRow ? 'true' : undefined;
  if (edge === 'right') return colIndex === bounds.endCol ? 'true' : undefined;
  if (edge === 'bottom') return props.rowIndex === bounds.endRow ? 'true' : undefined;
  return colIndex === bounds.startCol ? 'true' : undefined;
}
</script>

<template>
  <div
    class="base-grid__scroll-track"
    :style="{ flex: '0 0 auto', width: `${props.scrollableTotalWidth}px` }"
  >
    <div
      v-for="entry in props.virtualColumns"
      :key="entry.column.id"
      class="base-grid__cell base-grid__cell--virtual"
      :class="{
        'base-grid__cell--title': entry.columnIndex === 0,
        'base-grid__cell--numeric': entry.registration.numeric,
        'base-grid__cell--pending': !props.record,
        'base-grid__cell--editing': props.isInlineEditingCell(
          props.record?.rowId,
          entry.column.id
        ),
        'base-grid__cell--popover-editing': isPopoverEditingCell(entry.column.id),
      }"
      role="gridcell"
      :aria-colindex="entry.columnIndex + 1"
      :aria-describedby="getDescribedByIds(entry.column)"
      :aria-invalid="
        props.getCellIssue(props.rowIndex, props.record?.rowId ?? null, entry.column.id)
          ? 'true'
          : undefined
      "
      :tabindex="
        props.isGridCellActive(props.rowIndex, props.record?.rowId ?? null, entry.column.id)
          ? 0
          : -1
      "
      :aria-selected="
        props.isGridCellSelected(
          props.rowIndex,
          props.record?.rowId ?? null,
          entry.column.id,
          entry.columnIndex
        )
          ? 'true'
          : 'false'
      "
      :aria-readonly="entry.readonly ? 'true' : undefined"
      :data-row-index="props.rowIndex"
      :data-row-id="props.record?.rowId"
      :data-column-id="entry.column.id"
      :data-insert-side="
        props.insertIndicator?.columnId === entry.column.id ? props.insertIndicator.side : undefined
      "
      :data-active="
        props.isGridCellActive(props.rowIndex, props.record?.rowId ?? null, entry.column.id)
          ? 'true'
          : undefined
      "
      :data-popover-editing="isPopoverEditingCell(entry.column.id) ? 'true' : undefined"
      :data-selected="
        props.isGridCellSelected(
          props.rowIndex,
          props.record?.rowId ?? null,
          entry.column.id,
          entry.columnIndex
        )
          ? 'true'
          : undefined
      "
      :data-sel-top="hasRectEdge(props.selectionBounds, entry.columnIndex, 'top')"
      :data-sel-right="hasRectEdge(props.selectionBounds, entry.columnIndex, 'right')"
      :data-sel-bottom="hasRectEdge(props.selectionBounds, entry.columnIndex, 'bottom')"
      :data-sel-left="hasRectEdge(props.selectionBounds, entry.columnIndex, 'left')"
      :data-fill-handle-cell="
        props.isFillHandleCell(props.rowIndex, entry.columnIndex) ? 'true' : undefined
      "
      :data-fill-preview="
        props.isCellInFillPreview(props.rowIndex, entry.columnIndex) ? 'true' : undefined
      "
      :data-fill-preview-top="hasRectEdge(props.fillPreviewBounds, entry.columnIndex, 'top')"
      :data-fill-preview-right="hasRectEdge(props.fillPreviewBounds, entry.columnIndex, 'right')"
      :data-fill-preview-bottom="hasRectEdge(props.fillPreviewBounds, entry.columnIndex, 'bottom')"
      :data-fill-preview-left="hasRectEdge(props.fillPreviewBounds, entry.columnIndex, 'left')"
      :data-image-drop-active="
        props.isCellImageDropTarget?.(props.rowIndex, entry.column.id) ? 'true' : undefined
      "
      :data-issue="
        props.getCellIssue(props.rowIndex, props.record?.rowId ?? null, entry.column.id)
          ? 'true'
          : undefined
      "
      :data-text-single-line="
        entry.column.type === 'text' &&
        entry.column.settings?.multiline === false
          ? 'true'
          : undefined
      "
      :style="{
        width: `${entry.virtual.size}px`,
        transform: `translateX(${entry.offsetInTrack}px)`,
      }"
    >
      <BaseGridCellEditor
        v-if="
          props.editSession && props.isInlineEditingCell(props.record?.rowId, entry.column.id)
        "
        :draft="props.editSession.draft"
        :input-mode="entry.registration.inputMode"
        :align="entry.registration.align"
        :error-message="props.activeEditErrorMessage"
        :conflict="props.editSession.conflict"
        :has-unique-conflict="Boolean(props.editSession.uniqueConflict)"
        :submitting="props.editSession.submitting"
        :field-label="entry.column.label"
        :translate="props.translate"
        :multiline="
          shouldUseMultilineEditor({
            registration: entry.registration,
            columnMultiline: entry.column.settings?.multiline,
            rowHeight: props.rowHeight,
            draft: props.editSession.draft,
          })
        "
        :row-height="props.rowHeight"
        :max-editor-height="props.maxEditorHeight"
        :open-upward="props.openUpward"
        @update:draft="emit('update:draft', $event)"
        @commit="emit('commit', $event)"
        @cancel="emit('cancel')"
        @resolve-conflict-use-mine="emit('resolveConflictUseMine')"
        @resolve-conflict-use-latest="emit('resolveConflictUseLatest')"
        @blur-outside="emit('blurOutside', $event)"
        @open-conflict-record="emit('openConflictRecord')"
      />
      <span v-else-if="entry.columnIndex === 0" class="base-grid__title-content">
        <BaseGridCellDisplay
          v-if="props.record && props.isRichCellDisplay(entry.registration, entry.column)"
          :column="entry.column"
          :registration="entry.registration"
          :value="props.record.cells[entry.column.id]"
          :presentation="props.record.presentation?.[entry.column.id]"
          :readonly="entry.readonly"
          :can-choose-image="Boolean(props.table.pickImageAssets || props.table.listProjectImageAssets)"
          :resolve-asset-url="props.table.resolveAssetUrl"
          :open-external-url="props.table.openExternalUrl"
          :translate="props.translate"
        />
        <span
          v-else-if="props.rowHeight > 36 && !entry.registration.numeric"
          class="base-grid__cell-clamp"
        >{{ props.formatPlainCell(props.record, entry.column, entry.registration, '…') }}</span>
        <template v-else>{{
          props.formatPlainCell(props.record, entry.column, entry.registration, '…')
        }}</template>
      </span>
      <BaseGridCellDisplay
        v-else-if="props.record && props.isRichCellDisplay(entry.registration, entry.column)"
        :column="entry.column"
        :registration="entry.registration"
        :value="props.record.cells[entry.column.id]"
        :presentation="props.record.presentation?.[entry.column.id]"
        :readonly="entry.readonly"
        :can-choose-image="Boolean(props.table.pickImageAssets || props.table.listProjectImageAssets)"
        :resolve-asset-url="props.table.resolveAssetUrl"
        :open-external-url="props.table.openExternalUrl"
        :translate="props.translate"
      />
      <span
        v-else-if="props.rowHeight > 36 && !entry.registration.numeric"
        class="base-grid__cell-clamp"
      >{{ props.formatPlainCell(props.record, entry.column, entry.registration, '') }}</span>
      <span v-else class="base-grid__cell-plain">{{
        props.formatPlainCell(props.record, entry.column, entry.registration, '')
      }}</span>
      <BaseGridGenerationCellBadge
        v-if="props.getVisibleGenerationBadge(props.rowIndex, entry.column, props.record) && props.record"
        :state="props.getVisibleGenerationBadge(props.rowIndex, entry.column, props.record)!"
        :can-regenerate="props.hasGenerationPort"
        :retry-disabled="props.isGenerationColumnActive?.(entry.column.id) ?? false"
        :show-hover-action="props.isCellHoveredOrActive(props.rowIndex, entry.column.id)"
        :translate="props.translate"
        @retry="emit('retryGeneration', entry.column.id, props.record.rowId)"
        @regenerate="emit('regenerateCell', entry.column.id, props.record.rowId)"
        @open-model-settings="emit('openModelSettings', $event)"
      />
      <BaseGridCellSourceBadge
        v-else-if="getWrittenAt(entry.column) !== undefined"
        :written-at="getWrittenAt(entry.column)"
        :description-id="getSourceDescriptionId(entry.column)"
        :translate="props.translate"
      />
      <span
        v-if="
          entry.columnIndex === 0 &&
          props.record &&
          !props.isInlineEditingCell(props.record.rowId, entry.column.id)
        "
        class="base-grid__row-expand"
        @mousedown.stop
        @dblclick.stop
      >
        <IconButton
          size="xs"
          variant="ghost"
          :label="tGrid('base.grid.row.expandDetailAria')"
          data-row-action="expand-detail"
          :data-row-id="props.record.rowId"
          @click.stop="emit('openRowDetail', props.rowIndex, props.record.rowId)"
        >
          <!-- 详情在右侧栏打开，用右侧栏图标；全屏图标只留给详情里的“放大查看”。 -->
          <SidebarIcon class="base-grid__right-pane-icon" />
        </IconButton>
      </span>
      <span
        v-if="props.getCellIssue(props.rowIndex, props.record?.rowId ?? null, entry.column.id)"
        :id="getIssueDescriptionId(entry.column)"
        class="base-grid__sr-only"
      >
        {{
          props.getCellIssue(props.rowIndex, props.record?.rowId ?? null, entry.column.id)?.message
        }}
      </span>
      <div
        v-if="props.isFillHandleCell(props.rowIndex, entry.columnIndex)"
        class="base-grid__fill-handle"
        data-fill-handle="true"
        role="presentation"
        @mousedown.stop.prevent="emit('fillHandleMouseDown', $event)"
      />
    </div>
  </div>
</template>
