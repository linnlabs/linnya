<script setup lang="ts">
import type { BaseView, BaseWindowRow } from '@plugin/base/shared';
import { IconButton } from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon, FullscreenIcon } from '@linnya/renderer-ui/icons';
import { computed, shallowRef } from 'vue';
import { defaultGridText } from '../../localization/messages';
import type { GridCellEditorRegistration, GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  formatGridMessage,
  resolveGridText,
  type GridMessageKey,
} from '../definitions/gridMessages';
import type {
  BaseGridColumn,
  BaseGridRowHeight,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  computeMultilineEditorMaxHeight,
  shouldOpenMultilineEditorUpward,
  shouldUseMultilineEditor,
} from '../functions/cellEditors';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import { formatInvalidReferenceNotices } from '../functions/gridColumnMenu';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import { resolveGridStatusBanner } from '../functions/gridStatusBanner';
import { checkManualRowReorderAllowed } from '../functions/gridStructureOps';
import { useGridRuntime } from '../orchestration/useGridRuntime';
import BaseGridCellDisplay from './BaseGridCellDisplay.vue';
import BaseGridCellEditor from './BaseGridCellEditor.vue';
import BaseGridColumnDialogs from './BaseGridColumnDialogs.vue';
import BaseGridColumnMenu from './BaseGridColumnMenu.vue';
import BaseGridFloatingEditor from './BaseGridFloatingEditor.vue';
import BaseGridGroupRow from './BaseGridGroupRow.vue';
import BaseGridHeader from './BaseGridHeader.vue';
import BaseGridStatusBanners from './BaseGridStatusBanners.vue';

const emit = defineEmits<{
  openRowDetail: [rowId: string];
}>();

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns?: readonly BaseGridColumn[];
    hiddenColumns?: readonly BaseGridColumn[];
    groupColumnId?: string;
    invalidReferences?: BaseView['invalidReferences'];
    editorRegistry?: GridCellEditorRegistry;
    rowHeight?: BaseGridRowHeight;
    prefetchEnabled?: boolean;
    clipboardWriter?: GridClipboardWriter;
    copyLimits?: GridCopyLimits;
    pasteLimits?: GridPasteLimits;
    emptyText?: string;
    ariaLabel?: string;
    translate?: (message: string) => string;
  }>(),
  {
    columns: undefined,
    hiddenColumns: undefined,
    groupColumnId: undefined,
    invalidReferences: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    rowHeight: 36,
    prefetchEnabled: true,
    clipboardWriter: undefined,
    copyLimits: undefined,
    pasteLimits: undefined,
    emptyText: undefined,
    ariaLabel: undefined,
    translate: defaultGridText,
  }
);

const {
  viewportRef,
  resolvedColumns,
  columnSplit,
  frozenLeftRegistration,
  virtualColumns,
  horizontalMetrics,
  geometry,
  viewportHeight,
  physicalScrollTop,
  scrollLeft,
  rowWindow,
  renderedRows,
  rowCount,
  grouping,
  activeGroupColumn,
  gridFind,
  isActiveCellMounted,
  editController,
  copyController,
  pasteAndFill,
  structureOps,
  columnMenu,
  hiddenColumns,
  sorts,
  selectionState,
  selectionBounds,
  onViewportScroll,
  onViewportWheel,
  onViewportKeydown,
  onViewportCopy,
  onViewportCut,
  onViewportPaste,
  onFillHandleMouseDown,
  getCellIssue,
  isCellInFillPreview,
  isFillHandleCell,
  onViewportFocusIn,
  onViewportFocusOut,
  onBodyMouseDown,
  onBodyDoubleClick,
  handleEditorCommit,
  commitDirectValueAndMove,
  handleEditorCancel,
  locateEditedCell,
  handleConflictUseMine,
  handleConflictUseLatest,
  handleEditorBlurOutside,
  isGridCellActive,
  isGridCellSelected,
  exposed,
} = useGridRuntime({
  table: computed(() => props.table),
  columns: computed(() => props.columns),
  hiddenColumns: computed(() => props.hiddenColumns ?? props.table.hiddenColumns),
  groupColumnId: computed(() => props.groupColumnId ?? props.table.groupColumnId),
  editorRegistry: computed(() => props.editorRegistry),
  rowHeight: computed(() => props.rowHeight),
  prefetchEnabled: computed(() => props.prefetchEnabled),
  clipboardWriter: computed(() => props.clipboardWriter),
  copyLimits: props.copyLimits,
  pasteLimits: props.pasteLimits,
  translate: computed(() => props.translate),
});

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const maxEditorHeight = computed(() =>
  computeMultilineEditorMaxHeight(viewportHeight.value, props.rowHeight)
);

const canResizeColumns = computed(() => Boolean(props.table.source.operations?.saveViewColumns));
const canReorderColumns = computed(() => Boolean(props.table.source.operations?.saveViewColumns));
const canHideColumns = computed(
  () => Boolean(props.table.source.operations?.saveViewColumns) && resolvedColumns.value.length > 1
);
const canRestoreHiddenColumns = computed(() =>
  Boolean(props.table.source.operations?.saveViewColumns)
);
const canInsertRows = computed(() => Boolean(props.table.source.operations?.addRow));
const canDeleteRows = computed(() => Boolean(props.table.source.operations?.deleteRow));
const hasRowReorderPort = computed(() => Boolean(props.table.source.operations?.moveRow));
const activeMenuColumnId = computed(() =>
  columnMenu.openMenu.value?.kind === 'column' ? columnMenu.openMenu.value.column.id : null
);
const invalidReferenceNotices = computed(() =>
  formatInvalidReferenceNotices(
    props.invalidReferences ?? props.table.invalidReferences,
    props.translate
  )
);
const rowReorderCheck = computed(() => checkManualRowReorderAllowed(sorts.value, props.translate));
const hoveredRowIndex = shallowRef<number | null>(null);

function onBodyMouseMove(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const rowEl = target.closest<HTMLElement>('.base-grid__row[data-row-index]');
  if (!rowEl || rowEl.dataset.rowIndex === undefined) return;
  const next = Number(rowEl.dataset.rowIndex);
  if (Number.isSafeInteger(next) && hoveredRowIndex.value !== next) {
    hoveredRowIndex.value = next;
  }
}

function onBodyMouseLeave(): void {
  hoveredRowIndex.value = null;
}

function shouldShowRowDragHandle(rowIndex: number, rowId: string | undefined): boolean {
  if (!hasRowReorderPort.value || isRowEditing(rowId)) return false;
  return (
    hoveredRowIndex.value === rowIndex ||
    isRowActive(rowIndex) ||
    structureOps.rowDrag.value?.draggedRowIndex === rowIndex
  );
}

function shouldShowRowExpandButton(rowIndex: number, rowId: string | undefined): boolean {
  if (!rowId || isRowEditing(rowId)) return false;
  return hoveredRowIndex.value === rowIndex || isRowActive(rowIndex);
}

const statusBanner = computed(() =>
  resolveGridStatusBanner({
    translate: props.translate,
    copyState: copyController.state.value,
    cancelCopy: copyController.cancelCopy,
    dismissCopyError: copyController.dismissError,
    pasteState: pasteAndFill.state.value,
    clearPasteIssues: pasteAndFill.clearIssues,
    structureNotice: structureOps.noticeMessage.value,
    clearStructureNotice: structureOps.clearNotice,
    editTransientError: editController.transientError.value,
    clearEditTransientError: editController.clearTransientError,
    columnNotice: columnMenu.notice.value,
    clearColumnNotice: columnMenu.clearNotice,
    pendingColumnUndo: columnMenu.pendingUndo.value,
    undoLastColumnChange: () => void columnMenu.undoLastColumnChange(),
    clearPendingColumnUndo: columnMenu.clearPendingUndo,
    pendingRowRestore: structureOps.pendingRowRestore.value,
    restoreLastDeletedRows: () => void structureOps.restoreLastDeletedRows(),
    clearPendingRowRestore: structureOps.clearPendingRowRestore,
  })
);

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
  return registration.formatDisplay(record.cells[column.id], {
    column,
    presentationText: record.presentation?.[column.id]?.text,
    translate: props.translate,
  });
}

function isRichCellDisplay(registration: GridCellEditorRegistration): boolean {
  const kind = registration.displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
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

function isRowEditing(rowId: string | undefined): boolean {
  const session = editController.session.value;
  return Boolean(session && rowId && session.rowId === rowId);
}

function isRowActive(rowIndex: number): boolean {
  return selectionState.value.active?.rowIndex === rowIndex;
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

function deleteSelectedLabel(): string {
  const count = selectionBounds.value?.rowCount ?? 1;
  return count > 1
    ? tGrid('base.grid.row.deleteSelectedAria', { count })
    : tGrid('base.grid.row.deleteCurrentAria');
}

defineExpose(exposed);
</script>

<template>
  <section
    class="base-grid"
    :data-row-height="props.rowHeight"
    :data-clip-left="horizontalMetrics.hasLeftClip ? 'true' : 'false'"
    :data-clip-right="horizontalMetrics.hasRightClip ? 'true' : 'false'"
    :data-row-reorder-disabled="!rowReorderCheck.allowed ? 'true' : undefined"
  >
    <BaseGridStatusBanners
      :invalid-reference-notices="invalidReferenceNotices"
      :status-banner="statusBanner"
    />
    <div v-if="resolvedColumns.length === 0" class="base-grid__empty">
      <p>{{ emptyText ?? translate('base.document.empty') }}</p>
    </div>
    <div
      v-else
      ref="viewportRef"
      class="base-grid__viewport"
      role="grid"
      aria-multiselectable="true"
      :tabindex="isActiveCellMounted ? -1 : 0"
      :aria-label="ariaLabel ?? translate('base.document.label')"
      :aria-rowcount="rowCount + 1"
      :aria-colcount="resolvedColumns.length + 1"
      @scroll="onViewportScroll"
      @wheel="onViewportWheel"
      @keydown="onViewportKeydown"
      @copy="onViewportCopy"
      @cut="onViewportCut"
      @paste="onViewportPaste"
      @focusin="onViewportFocusIn"
      @focusout="onViewportFocusOut"
    >
      <BaseGridHeader
        :resolved-columns="resolvedColumns"
        :column-split="columnSplit"
        :frozen-left-registration="frozenLeftRegistration"
        :virtual-columns="virtualColumns"
        :horizontal-metrics="horizontalMetrics"
        :column-drag="structureOps.columnDrag.value"
        :can-resize-columns="canResizeColumns"
        :can-reorder-columns="canReorderColumns"
        :can-hide-columns="canHideColumns"
        :has-column-operations="columnMenu.hasColumnOperations.value"
        :hidden-column-count="hiddenColumns.length"
        :can-restore-hidden-columns="canRestoreHiddenColumns"
        :active-menu-column-id="activeMenuColumnId"
        :actions-label="translate('base.grid.actions')"
        :translate="translate"
        @resize-start="structureOps.onColumnResizeMouseDown"
        @resize-auto-fit="structureOps.autoFitColumnWidth"
        @reorder-start="structureOps.onColumnHeaderDragStart"
        @open-column-menu="columnMenu.openColumnMenu"
        @open-hidden-menu="columnMenu.openHiddenColumnsMenu"
      />

      <div
        class="base-grid__body"
        role="rowgroup"
        :style="{
          height: `${geometry.physicalTotalHeight}px`,
          width: `${horizontalMetrics.renderedRowWidth}px`,
        }"
        @mousedown="onBodyMouseDown"
        @dblclick="onBodyDoubleClick"
        @mousemove="onBodyMouseMove"
        @mouseleave="onBodyMouseLeave"
      >
        <template v-for="item in renderedRows" :key="item.slot.index">
          <BaseGridGroupRow
            v-if="item.kind === 'group-header'"
            :section="item.section"
            :group-column="activeGroupColumn"
            :flat-row-index="item.slot.index"
            :row-height="props.rowHeight"
            :rendered-row-width="horizontalMetrics.renderedRowWidth"
            :physical-top="item.slot.physicalTop"
            :translate="translate"
            @toggle="grouping.toggleGroupCollapsed"
          />
          <div
            v-else
            class="base-grid__row"
            :class="{
              'base-grid__row--editing': isRowEditing(item.record?.rowId),
              'base-grid__row--dragging': structureOps.rowDrag.value?.draggedRowIndex === item.slot.index,
            }"
            role="row"
            :aria-rowindex="item.slot.index + 2"
            :data-row-index="item.slot.index"
            :data-row-id="item.record?.rowId"
            :data-row-drop="getRowDropSide(item.slot.index)"
            :data-find-match="gridFind.state.value.activeFlatRowIndex === item.slot.index ? 'true' : undefined"
            :style="{
              height: `${props.rowHeight}px`,
              width: `${horizontalMetrics.renderedRowWidth}px`,
              transform: `translateY(${item.slot.physicalTop}px)`,
            }"
          >
          <div
            v-if="columnSplit.frozenLeftColumn && frozenLeftRegistration"
            class="base-grid__cell base-grid__cell--frozen-left"
            :class="{
              'base-grid__cell--numeric': frozenLeftRegistration.numeric,
              'base-grid__cell--pending': !item.record,
              'base-grid__cell--editing': isInlineEditingCell(
                item.record?.rowId,
                columnSplit.frozenLeftColumn.id
              ),
              'base-grid__cell--with-row-drag': hasRowReorderPort,
            }"
            role="gridcell"
            aria-colindex="1"
            :tabindex="isGridCellActive(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id) ? 0 : -1"
            :aria-selected="isGridCellSelected(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id, 0) ? 'true' : 'false'"
            :aria-readonly="!frozenLeftRegistration.editable || columnSplit.frozenLeftColumn.readonly ? 'true' : undefined"
            :data-row-index="item.slot.index"
            :data-row-id="item.record?.rowId"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :data-active="isGridCellActive(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id) ? 'true' : undefined"
            :data-selected="isGridCellSelected(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id, 0) ? 'true' : undefined"
            :data-fill-preview="isCellInFillPreview(item.slot.index, 0) ? 'true' : undefined"
            :data-issue="getCellIssue(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id) ? 'true' : undefined"
            :title="getCellIssue(item.slot.index, item.record?.rowId ?? null, columnSplit.frozenLeftColumn.id)?.message ?? undefined"
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            <span
              v-if="shouldShowRowDragHandle(item.slot.index, item.record?.rowId)"
              class="base-grid__row-drag-handle"
              data-row-drag-handle="true"
              :data-row-index="item.slot.index"
              :data-disabled="!rowReorderCheck.allowed ? 'true' : undefined"
              :aria-disabled="!rowReorderCheck.allowed ? 'true' : undefined"
              :title="rowReorderCheck.reason ?? tGrid('base.grid.row.dragHandleTitle')"
            />
            <BaseGridCellEditor
              v-if="
                editController.session.value &&
                isInlineEditingCell(item.record?.rowId, columnSplit.frozenLeftColumn.id)
              "
              :draft="editController.session.value.draft"
              :input-mode="frozenLeftRegistration.inputMode"
              :align="frozenLeftRegistration.align"
              :error-message="activeEditErrorMessage"
              :conflict="editController.session.value.conflict"
              :submitting="editController.session.value.submitting"
              :field-label="columnSplit.frozenLeftColumn.label"
              :translate="translate"
              :multiline="
                shouldUseMultilineEditor({
                  registration: frozenLeftRegistration,
                  columnMultiline: columnSplit.frozenLeftColumn.multiline,
                  rowHeight: props.rowHeight,
                  draft: editController.session.value.draft,
                })
              "
              :row-height="props.rowHeight"
              :max-editor-height="maxEditorHeight"
              :open-upward="isEditorUpward(item.slot.physicalTop)"
              @update:draft="editController.setDraft"
              @commit="handleEditorCommit"
              @cancel="handleEditorCancel"
              @resolve-conflict-use-mine="handleConflictUseMine"
              @resolve-conflict-use-latest="handleConflictUseLatest"
              @blur-outside="handleEditorBlurOutside"
            />
            <BaseGridCellDisplay
              v-else-if="item.record && isRichCellDisplay(frozenLeftRegistration)"
              :column="columnSplit.frozenLeftColumn"
              :registration="frozenLeftRegistration"
              :value="item.record.cells[columnSplit.frozenLeftColumn.id]"
              :presentation-text="item.record.presentation?.[columnSplit.frozenLeftColumn.id]?.text"
              :readonly="Boolean(columnSplit.frozenLeftColumn.readonly)"
              :resolve-asset-url="props.table.resolveAssetUrl"
              :open-external-url="props.table.openExternalUrl"
              :translate="translate"
            />
            <span
              v-else-if="props.rowHeight > 36 && !frozenLeftRegistration.numeric"
              class="base-grid__cell-clamp"
            >{{ formatPlainCell(item.record, columnSplit.frozenLeftColumn, frozenLeftRegistration, '…') }}</span>
            <template v-else>{{
              formatPlainCell(item.record, columnSplit.frozenLeftColumn, frozenLeftRegistration, '…')
            }}</template>
            <span
              v-if="shouldShowRowExpandButton(item.slot.index, item.record?.rowId) && item.record"
              class="base-grid__row-expand"
              @mousedown.stop
              @dblclick.stop
            >
              <IconButton
                size="xs"
                variant="ghost"
                :label="tGrid('base.grid.row.expandDetailAria')"
                data-row-action="expand-detail"
                :data-row-id="item.record.rowId"
                @click.stop="emit('openRowDetail', item.record.rowId)"
              >
                <FullscreenIcon />
              </IconButton>
            </span>
            <div
              v-if="isFillHandleCell(item.slot.index, 0)"
              class="base-grid__fill-handle"
              data-fill-handle="true"
              role="presentation"
              @mousedown.stop.prevent="onFillHandleMouseDown"
            />
          </div>

          <div
            class="base-grid__scroll-track"
            :style="{ minWidth: `${columnSplit.scrollableTotalWidth}px` }"
          >
            <div
              v-for="entry in virtualColumns"
              :key="entry.column.id"
              class="base-grid__cell base-grid__cell--virtual"
              :class="{
                'base-grid__cell--numeric': entry.registration.numeric,
                'base-grid__cell--pending': !item.record,
                'base-grid__cell--editing': isInlineEditingCell(
                  item.record?.rowId,
                  entry.column.id
                ),
              }"
              role="gridcell"
              :aria-colindex="entry.columnIndex + 1"
              :tabindex="isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id) ? 0 : -1"
              :aria-selected="isGridCellSelected(item.slot.index, item.record?.rowId ?? null, entry.column.id, entry.columnIndex) ? 'true' : 'false'"
              :aria-readonly="entry.readonly ? 'true' : undefined"
              :data-row-index="item.slot.index"
              :data-row-id="item.record?.rowId"
              :data-column-id="entry.column.id"
              :data-active="isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id) ? 'true' : undefined"
              :data-selected="isGridCellSelected(item.slot.index, item.record?.rowId ?? null, entry.column.id, entry.columnIndex) ? 'true' : undefined"
              :data-fill-preview="isCellInFillPreview(item.slot.index, entry.columnIndex) ? 'true' : undefined"
              :data-issue="getCellIssue(item.slot.index, item.record?.rowId ?? null, entry.column.id) ? 'true' : undefined"
              :title="getCellIssue(item.slot.index, item.record?.rowId ?? null, entry.column.id)?.message ?? undefined"
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              <BaseGridCellEditor
                v-if="
                  editController.session.value &&
                  isInlineEditingCell(item.record?.rowId, entry.column.id)
                "
                :draft="editController.session.value.draft"
                :input-mode="entry.registration.inputMode"
                :align="entry.registration.align"
                :error-message="activeEditErrorMessage"
                :conflict="editController.session.value.conflict"
                :submitting="editController.session.value.submitting"
                :field-label="entry.column.label"
                :translate="translate"
                :multiline="
                  shouldUseMultilineEditor({
                    registration: entry.registration,
                    columnMultiline: entry.column.multiline,
                    rowHeight: props.rowHeight,
                    draft: editController.session.value.draft,
                  })
                "
                :row-height="props.rowHeight"
                :max-editor-height="maxEditorHeight"
                :open-upward="isEditorUpward(item.slot.physicalTop)"
                @update:draft="editController.setDraft"
                @commit="handleEditorCommit"
                @cancel="handleEditorCancel"
                @resolve-conflict-use-mine="handleConflictUseMine"
                @resolve-conflict-use-latest="handleConflictUseLatest"
                @blur-outside="handleEditorBlurOutside"
              />
              <BaseGridCellDisplay
                v-else-if="item.record && isRichCellDisplay(entry.registration)"
                :column="entry.column"
                :registration="entry.registration"
                :value="item.record.cells[entry.column.id]"
                :presentation-text="item.record.presentation?.[entry.column.id]?.text"
                :readonly="entry.readonly"
                :resolve-asset-url="props.table.resolveAssetUrl"
                :open-external-url="props.table.openExternalUrl"
                :translate="translate"
              />
              <span
                v-else-if="props.rowHeight > 36 && !entry.registration.numeric"
                class="base-grid__cell-clamp"
              >{{ formatPlainCell(item.record, entry.column, entry.registration, '') }}</span>
              <template v-else>{{
                formatPlainCell(item.record, entry.column, entry.registration, '')
              }}</template>
              <div
                v-if="isFillHandleCell(item.slot.index, entry.columnIndex)"
                class="base-grid__fill-handle"
                data-fill-handle="true"
                role="presentation"
                @mousedown.stop.prevent="onFillHandleMouseDown"
              />
            </div>
          </div>

          <div
            class="base-grid__cell base-grid__cell--frozen-right"
            role="gridcell"
            :aria-colindex="resolvedColumns.length + 1"
            :style="{ width: `${columnSplit.actionColumnWidth}px` }"
          >
            <span
              v-if="(canInsertRows || canDeleteRows) && isRowActive(item.slot.index)"
              class="base-grid__row-actions"
              @mousedown.stop
            >
              <IconButton
                v-if="canInsertRows"
                size="xs"
                variant="ghost"
                :label="tGrid('base.grid.row.insertBelowAria')"
                data-row-action="insert-below"
                @click.stop="structureOps.insertRowBelowActive()"
              >
                <AddIcon />
              </IconButton>
              <IconButton
                v-if="canDeleteRows"
                size="xs"
                variant="ghost"
                tone="danger"
                :label="deleteSelectedLabel()"
                data-row-action="delete-selected"
                @click.stop="structureOps.deleteSelectedRows()"
              >
                <DeleteIcon />
              </IconButton>
            </span>
          </div>
          </div>
        </template>
      </div>
    </div>

    <BaseGridFloatingEditor
      v-if="editController.session.value?.interactionMode === 'popover'"
      :session="editController.session.value"
      :table="props.table"
      :viewport-el="viewportRef"
      :physical-scroll-top="physicalScrollTop"
      :scroll-left="scrollLeft"
      :visible-first-row="rowWindow.visibleFirst"
      :visible-last-row="rowWindow.visibleLast"
      :translate="translate"
      @update:draft="editController.setDraft"
      @update:draft-value="editController.setDraftValue"
      @update:filter-query="editController.setFilterQuery"
      @commit="handleEditorCommit"
      @commit-value="commitDirectValueAndMove"
      @cancel="handleEditorCancel"
      @resolve-conflict-use-mine="handleConflictUseMine"
      @resolve-conflict-use-latest="handleConflictUseLatest"
      @locate-cell="locateEditedCell"
    />

    <BaseGridColumnMenu
      v-if="columnMenu.openMenu.value"
      :open-menu="columnMenu.openMenu.value"
      :column-actions="columnMenu.openMenuActions.value"
      :hidden-columns="hiddenColumns"
      :translate="translate"
      @close="columnMenu.closeMenu"
      @select-column-action="columnMenu.triggerColumnAction"
      @restore-hidden-column="columnMenu.restoreHidden"
    />

    <BaseGridColumnDialogs
      v-if="columnMenu.activeDialog.value"
      :dialog="columnMenu.activeDialog.value"
      :translate="translate"
      @close="columnMenu.closeDialog"
      @update:rename-draft="columnMenu.setRenameDraft"
      @submit-rename="columnMenu.submitRename"
      @submit-remove="columnMenu.submitRemove"
      @add-option="columnMenu.addOptionDraft"
      @remove-option="columnMenu.removeOptionDraft"
      @update-option="columnMenu.updateOptionDraft"
      @move-option="columnMenu.moveOptionDraft"
      @submit-options="columnMenu.submitOptions"
      @select-target-type="columnMenu.selectChangeTypeTarget"
      @refresh-type-preview="columnMenu.refreshTypePreview"
      @confirm-type-change="columnMenu.confirmTypeChange"
    />
  </section>
</template>
