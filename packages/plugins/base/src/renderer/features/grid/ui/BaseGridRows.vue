<script setup lang="ts">
import { computed } from 'vue';
import type { BaseWindowRow } from '@plugin/base/shared';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import { resolveGridText, type GridTranslateFn } from '../definitions/gridMessages';
import type {
  BaseGridColumn,
  BaseGridRowHeight,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import {
  computeMultilineEditorMaxHeight,
  shouldOpenMultilineEditorUpward,
} from '../functions/cellEditors';
import { formatCardField } from '../functions/cardFieldDisplay';
import { usesRichCellDisplay } from '../functions/cellDisplayMode';
import type { GenerationCellState, GenerationKind } from '../functions/gridGeneration';
import type { useGridGeneration } from '../orchestration/useGridGeneration';
import type { useGridHoverState } from '../orchestration/useGridHoverState';
import type { useGridRuntime } from '../orchestration/useGridRuntime';
import type { useGridTasks } from '../orchestration/useGridTasks';
import BaseGridFrozenLeftCell from './BaseGridFrozenLeftCell.vue';
import BaseGridGroupRow from './BaseGridGroupRow.vue';
import BaseGridRowActionCell from './BaseGridRowActionCell.vue';
import BaseGridRowNumberCell from './BaseGridRowNumberCell.vue';
import BaseGridVirtualTrack from './BaseGridVirtualTrack.vue';
import type { GridOpenRowMenu } from './BaseGridRowMenu.vue';

const props = defineProps<{
  grid: Pick<
    ReturnType<typeof useGridRuntime>,
    | 'renderedRows'
    | 'geometry'
    | 'horizontalMetrics'
    | 'activeGroupColumn'
    | 'groupDateUnit'
    | 'canAddRowInGroup'
    | 'addingGroupKeyId'
    | 'grouping'
    | 'createRowInGroup'
    | 'editController'
    | 'selectionBounds'
    | 'structureOps'
    | 'rowSelection'
    | 'selectionState'
    | 'gridFind'
    | 'columnSplit'
    | 'frozenLeftEntries'
    | 'isGridCellActive'
    | 'isGridCellSelected'
    | 'fillPreviewBounds'
    | 'isCellInFillPreview'
    | 'isCellImageDropTarget'
    | 'isFillHandleCell'
    | 'getCellIssue'
    | 'handleEditorCommit'
    | 'handleEditorCancel'
    | 'handleConflictUseMine'
    | 'handleConflictUseLatest'
    | 'handleEditorBlurOutside'
    | 'onFillHandleMouseDown'
    | 'virtualColumns'
    | 'resolvedColumns'
    | 'viewportHeight'
    | 'physicalScrollTop'
    | 'dismissCellSelection'
  >;
  table: BaseGridTableSource;
  rowHeight: BaseGridRowHeight;
  activeDetailRowId?: string | null;
  translate: GridTranslateFn;
  generation: Pick<
    ReturnType<typeof useGridGeneration>,
    'getCellState' | 'hasGenerationPort' | 'getColumnBatch' | 'retryFailed' | 'regenerateCell'
  >;
  tasks: Pick<
    ReturnType<typeof useGridTasks>,
    'hasTaskPort' | 'getRowState' | 'busyRowId' | 'requestHumanAction'
  >;
  hoveredCell: ReturnType<typeof useGridHoverState>['hoveredCell']['value'];
  hoveredRowIndex: number | null;
  openRowMenu: GridOpenRowMenu | null;
  insertIndicator: { readonly columnId: string; readonly side: 'left' | 'right' } | null;
  rowReorderAllowed: boolean;
  hasRowReorderPort: boolean;
  isRowEditing: (rowId: string | undefined) => boolean;
  shouldShowRowExpandButton: ReturnType<typeof useGridHoverState>['shouldShowRowExpandButton'];
  handleOpenRowDetail: (rowIndex: number, rowId: string) => void;
  /** 打开占用了编辑中这一格新值的记录（“不允许重复”冲突）。 */
  handleOpenUniqueConflict: () => void;
  handleRowHandleClick: (
    rowIndex: number,
    record: BaseWindowRow,
    anchor: HTMLElement | null
  ) => void;
}>();
const emit = defineEmits<{ openModelSettings: [kind: GenerationKind] }>();
const {
  renderedRows,
  geometry,
  horizontalMetrics,
  activeGroupColumn,
  groupDateUnit,
  canAddRowInGroup,
  addingGroupKeyId,
  grouping,
  createRowInGroup,
  editController,
  selectionBounds,
  structureOps,
  rowSelection,
  selectionState,
  gridFind,
  columnSplit,
  frozenLeftEntries,
  isGridCellActive,
  isGridCellSelected,
  fillPreviewBounds,
  isCellInFillPreview,
  isCellImageDropTarget,
  isFillHandleCell,
  getCellIssue,
  handleEditorCommit,
  handleEditorCancel,
  handleConflictUseMine,
  handleConflictUseLatest,
  handleEditorBlurOutside,
  onFillHandleMouseDown,
  virtualColumns,
  resolvedColumns,
  viewportHeight,
  physicalScrollTop,
  dismissCellSelection,
} = props.grid;

const maxEditorHeight = computed(() =>
  computeMultilineEditorMaxHeight(viewportHeight.value, props.rowHeight)
);

function isCellHoveredOrActive(rowIndex: number, columnId: string): boolean {
  const h = props.hoveredCell;
  if (h && h.rowIndex === rowIndex && h.columnId === columnId) return true;
  const active = selectionState.value.active;
  return Boolean(active && active.rowIndex === rowIndex && active.columnId === columnId);
}

function getVisibleGenerationBadge(
  rowIndex: number,
  column: BaseGridColumn,
  record: BaseWindowRow | undefined
): GenerationCellState | null {
  if (!column.generation || !record || isInlineEditingCell(record.rowId, column.id)) return null;
  const state = props.generation.getCellState(column, record);
  if (state.kind !== 'idle') return state;
  if (props.generation.hasGenerationPort.value && isCellHoveredOrActive(rowIndex, column.id)) {
    return state;
  }
  return null;
}

function isGenerationColumnActive(columnId: string): boolean {
  return props.generation.getColumnBatch(columnId)?.stats.isRunning ?? false;
}

const activeEditErrorMessage = computed(() => {
  const raw = editController.session.value?.errorMessage;
  return raw ? resolveGridText(props.translate, raw) : null;
});

function formatPlainCell(
  record: BaseWindowRow | undefined,
  column: BaseGridColumn,
  registration: GridCellEditorRegistration,
  pendingPlaceholder: string
): string {
  if (!record) return pendingPlaceholder;
  return formatCardField(record, column, registration, props.translate);
}


function isInlineEditingCell(rowId: string | undefined, columnId: string): boolean {
  const session = editController.session.value;
  return Boolean(
    session &&
      session.interactionMode === 'inline-text' &&
      rowId &&
      session.rowId === rowId &&
      session.columnId === columnId
  );
}

function isRowTaskActionsVisible(rowIndex: number): boolean {
  if (props.hoveredRowIndex === rowIndex || selectionState.value.active?.rowIndex === rowIndex)
    return true;
  const bounds = selectionBounds.value;
  return Boolean(bounds && rowIndex >= bounds.startRow && rowIndex <= bounds.endRow);
}

function getRowDropSide(rowIndex: number): 'before' | 'after' | undefined {
  const drag = structureOps.rowDrag.value;
  if (!drag || drag.targetRowIndex !== rowIndex || drag.draggedRowIndex === rowIndex) {
    return undefined;
  }
  return drag.placement;
}

function isEditorUpward(physicalTop: number): boolean {
  return shouldOpenMultilineEditorUpward({
    cellPhysicalTop: physicalTop,
    physicalScrollTop: physicalScrollTop.value,
    viewportHeight: viewportHeight.value,
    rowHeight: props.rowHeight,
    maxEditorHeight: maxEditorHeight.value,
  });
}
</script>

<template>
  <div
    class="base-grid__body"
    role="rowgroup"
    :style="{
      height: `${geometry.physicalTotalHeight - geometry.bottomInset}px`,
      width: `${horizontalMetrics.totalContentWidth}px`,
    }"
    @mousedown.left.self="dismissCellSelection"
  >
    <template v-for="item in renderedRows" :key="item.slot.index">
      <BaseGridGroupRow
        v-if="item.kind === 'group-header'"
        :section="item.section"
        :group-column="activeGroupColumn"
        :date-unit="groupDateUnit"
        :can-add-row="canAddRowInGroup(item.section)"
        :adding-row="addingGroupKeyId === item.section.keyId"
        :flat-row-index="item.slot.index"
        :row-height="item.slot.height"
        :content-width="horizontalMetrics.totalContentWidth"
        :physical-top="item.slot.physicalTop"
        :translate="translate"
        @toggle="grouping.toggleGroupCollapsed"
        @add-row="section => void createRowInGroup(section)"
      />
      <div
        v-else
        class="base-grid__row"
        :class="{
          'base-grid__row--editing': isRowEditing(item.record?.rowId),
          'base-grid__row--has-fill-handle':
            !editController.session.value && selectionBounds?.endRow === item.slot.index,
          'base-grid__row--dragging':
            structureOps.rowDrag.value?.draggedRowIndex === item.slot.index,
          'base-grid__row--checked': rowSelection.isChecked(item.record?.rowId),
          'base-grid__row--detail-open': Boolean(
            props.activeDetailRowId && item.record?.rowId === props.activeDetailRowId
          ),
        }"
        role="row"
        :aria-rowindex="item.slot.index + 2"
        :data-row-index="item.slot.index"
        :data-row-id="item.record?.rowId"
        :data-active-row="selectionState.active?.rowIndex === item.slot.index ? 'true' : undefined"
        :data-row-drop="getRowDropSide(item.slot.index)"
        :data-detail-open="
          props.activeDetailRowId && item.record?.rowId === props.activeDetailRowId
            ? 'true'
            : undefined
        "
        :data-find-match="
          gridFind.state.value.activeFlatRowIndex === item.slot.index ? 'true' : undefined
        "
        :style="{
          height: `${props.rowHeight}px`,
          width: `${horizontalMetrics.totalContentWidth}px`,
          transform: `translateY(${item.slot.physicalTop}px)`,
        }"
        @mousedown.left.self="dismissCellSelection"
      >
        <BaseGridRowNumberCell
          v-if="columnSplit.rowNumberColumnWidth > 0"
          :row-index="item.slot.index"
          :row-number="item.rowNumber"
          :record="item.record"
          :width="columnSplit.rowNumberColumnWidth"
          :is-last-frozen="columnSplit.frozenLeftColumns.length === 0"
          :is-row-checked="rowSelection.isChecked(item.record?.rowId)"
          :is-editing="isRowEditing(item.record?.rowId)"
          :has-row-reorder-port="hasRowReorderPort"
          :row-reorder-allowed="rowReorderAllowed"
          :is-menu-open="Boolean(item.record && openRowMenu?.rowId === item.record.rowId)"
          :translate="translate"
          @toggle-row-select="
            (rowIdx, rowId, shift) => void rowSelection.toggleRow(rowIdx, rowId, shift)
          "
          @handle-click="handleRowHandleClick"
        />

        <BaseGridFrozenLeftCell
          v-for="frozenEntry in frozenLeftEntries"
          :key="frozenEntry.column.id"
          :row-index="item.slot.index"
          :col-index="frozenEntry.columnIndex"
          :is-title-column="frozenEntry.isTitleColumn"
          :is-last-frozen="frozenEntry.isLastFrozen"
          :record="item.record"
          :column="frozenEntry.column"
          :registration="frozenEntry.registration"
          :width="frozenEntry.column.width"
          :sticky-left="frozenEntry.stickyLeft"
          :row-height="props.rowHeight"
          :max-editor-height="maxEditorHeight"
          :open-upward="isEditorUpward(item.slot.physicalTop)"
          :table="props.table"
          :edit-session="editController.session.value"
          :is-editing="isInlineEditingCell(item.record?.rowId, frozenEntry.column.id)"
          :active-edit-error-message="activeEditErrorMessage"
          :show-expand-button="
            frozenEntry.isTitleColumn &&
            shouldShowRowExpandButton(item.slot.index, item.record?.rowId)
          "
          :is-active="
            isGridCellActive(item.slot.index, item.record?.rowId ?? null, frozenEntry.column.id)
          "
          :is-selected="
            isGridCellSelected(
              item.slot.index,
              item.record?.rowId ?? null,
              frozenEntry.column.id,
              frozenEntry.columnIndex
            )
          "
          :is-row-checked="rowSelection.isChecked(item.record?.rowId)"
          :selection-bounds="selectionBounds"
          :fill-preview-bounds="fillPreviewBounds"
          :is-fill-preview="isCellInFillPreview(item.slot.index, frozenEntry.columnIndex)"
          :is-image-drop-target="isCellImageDropTarget(item.slot.index, frozenEntry.column.id)"
          :show-fill-handle="isFillHandleCell(item.slot.index, frozenEntry.columnIndex)"
          :issue-message="
            getCellIssue(item.slot.index, item.record?.rowId ?? null, frozenEntry.column.id)
              ?.message ?? null
          "
          :plain-text="
            formatPlainCell(
              item.record,
              frozenEntry.column,
              frozenEntry.registration,
              frozenEntry.isTitleColumn ? '…' : ''
            )
          "
          :is-rich-display="usesRichCellDisplay(frozenEntry.registration, frozenEntry.column)"
          :generation-badge="
            getVisibleGenerationBadge(item.slot.index, frozenEntry.column, item.record)
          "
          :has-generation-port="generation.hasGenerationPort.value"
          :is-generation-column-active="isGenerationColumnActive(frozenEntry.column.id)"
          :is-hovered-or-active="isCellHoveredOrActive(item.slot.index, frozenEntry.column.id)"
          :insert-indicator-side="
            insertIndicator?.columnId === frozenEntry.column.id ? insertIndicator.side : null
          "
          :translate="translate"
          @update:draft="editController.setDraft"
          @commit="handleEditorCommit"
          @cancel="handleEditorCancel"
          @resolve-conflict-use-mine="handleConflictUseMine"
          @resolve-conflict-use-latest="handleConflictUseLatest"
          @blur-outside="handleEditorBlurOutside"
          @open-conflict-record="handleOpenUniqueConflict"
          @open-row-detail="handleOpenRowDetail"
          @fill-handle-mouse-down="onFillHandleMouseDown"
          @retry-generation="(colId, rowId) => generation.retryFailed(colId, [rowId])"
          @regenerate-cell="(colId, rowId) => generation.regenerateCell(colId, rowId)"
          @open-model-settings="emit('openModelSettings', $event)"
        />

        <BaseGridVirtualTrack
          :row-index="item.slot.index"
          :record="item.record"
          :virtual-columns="virtualColumns"
          :scrollable-total-width="columnSplit.scrollableTotalWidth"
          :row-height="props.rowHeight"
          :max-editor-height="maxEditorHeight"
          :open-upward="isEditorUpward(item.slot.physicalTop)"
          :table="props.table"
          :edit-session="editController.session.value"
          :active-edit-error-message="activeEditErrorMessage"
          :has-generation-port="generation.hasGenerationPort.value"
          :translate="translate"
          :is-inline-editing-cell="isInlineEditingCell"
          :is-grid-cell-active="isGridCellActive"
          :is-grid-cell-selected="isGridCellSelected"
          :selection-bounds="selectionBounds"
          :fill-preview-bounds="fillPreviewBounds"
          :is-cell-in-fill-preview="isCellInFillPreview"
          :is-cell-image-drop-target="isCellImageDropTarget"
          :is-fill-handle-cell="isFillHandleCell"
          :get-cell-issue="getCellIssue"
          :format-plain-cell="formatPlainCell"
          :is-rich-cell-display="usesRichCellDisplay"
          :get-visible-generation-badge="getVisibleGenerationBadge"
          :is-generation-column-active="isGenerationColumnActive"
          :is-cell-hovered-or-active="isCellHoveredOrActive"
          :insert-indicator="insertIndicator"
          @update:draft="editController.setDraft"
          @commit="handleEditorCommit"
          @cancel="handleEditorCancel"
          @resolve-conflict-use-mine="handleConflictUseMine"
          @resolve-conflict-use-latest="handleConflictUseLatest"
          @blur-outside="handleEditorBlurOutside"
          @open-conflict-record="handleOpenUniqueConflict"
          @open-row-detail="handleOpenRowDetail"
          @fill-handle-mouse-down="onFillHandleMouseDown"
          @retry-generation="(colId, rowId) => generation.retryFailed(colId, [rowId])"
          @regenerate-cell="(colId, rowId) => generation.regenerateCell(colId, rowId)"
          @open-model-settings="emit('openModelSettings', $event)"
        />

        <BaseGridRowActionCell
          v-if="tasks.hasTaskPort.value && columnSplit.taskColumnWidth > 0"
          :col-index="resolvedColumns.length + 1"
          :add-column-width="columnSplit.addColumnWidth"
          :task-column-width="columnSplit.taskColumnWidth"
          :is-sticky="columnSplit.isActionColumnSticky"
          :record="item.record"
          :has-task-port="tasks.hasTaskPort.value"
          :task-state="item.record ? tasks.getRowState(item.record) : null"
          :task-busy="Boolean(item.record && tasks.busyRowId.value === item.record.rowId)"
          :show-task-actions="isRowTaskActionsVisible(item.slot.index)"
          :translate="translate"
          @task-action="
            (kind, anchorEl) => item.record && tasks.requestHumanAction(item.record, kind, anchorEl)
          "
        />
      </div>
    </template>
  </div>
</template>
