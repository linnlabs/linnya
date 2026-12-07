<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import type { BaseGridMutationPort } from '../definitions/gridMutationPort';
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
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import { useGridRuntime } from '../orchestration/useGridRuntime';
import BaseGridCellEditor from './BaseGridCellEditor.vue';

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns?: readonly BaseGridColumn[];
    editorRegistry?: GridCellEditorRegistry;
    rowHeight?: BaseGridRowHeight;
    prefetchEnabled?: boolean;
    mutationPort?: BaseGridMutationPort;
    clipboardWriter?: GridClipboardWriter;
    copyLimits?: GridCopyLimits;
    pasteLimits?: GridPasteLimits;
    emptyText?: string;
    ariaLabel?: string;
  }>(),
  {
    columns: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    rowHeight: 36,
    prefetchEnabled: true,
    mutationPort: undefined,
    clipboardWriter: undefined,
    copyLimits: undefined,
    pasteLimits: undefined,
    emptyText: '还没有列',
    ariaLabel: '多维表格',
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
  renderedRows,
  rowCount,
  isActiveCellMounted,
  editController,
  copyController,
  pasteAndFill,
  onViewportScroll,
  onViewportWheel,
  onViewportKeydown,
  onViewportCopy,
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
  handleEditorCancel,
  handleEditorBlurOutside,
  isGridCellActive,
  isGridCellSelected,
  exposed,
} = useGridRuntime({
  table: computed(() => props.table),
  columns: computed(() => props.columns),
  editorRegistry: computed(() => props.editorRegistry),
  rowHeight: computed(() => props.rowHeight),
  prefetchEnabled: computed(() => props.prefetchEnabled),
  mutationPort: computed(() => props.mutationPort),
  clipboardWriter: computed(() => props.clipboardWriter),
  copyLimits: props.copyLimits,
  pasteLimits: props.pasteLimits,
});

const maxEditorHeight = computed(() =>
  computeMultilineEditorMaxHeight(viewportHeight.value, props.rowHeight)
);

function isRowEditing(rowId: string | undefined): boolean {
  const session = editController.session.value;
  return Boolean(session && rowId && session.rowId === rowId);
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

defineExpose(exposed);
</script>

<template>
  <section
    class="base-grid"
    :data-row-height="props.rowHeight"
    :data-clip-left="horizontalMetrics.hasLeftClip ? 'true' : 'false'"
    :data-clip-right="horizontalMetrics.hasRightClip ? 'true' : 'false'"
  >
    <div
      v-if="
        copyController.state.value.active ||
        copyController.state.value.errorMessage ||
        pasteAndFill.state.value.summaryMessage
      "
      class="base-grid__status-bar"
      :class="{
        'base-grid__status-bar--error': Boolean(
          copyController.state.value.errorMessage || pasteAndFill.state.value.summaryMessage
        ),
      }"
      :role="
        copyController.state.value.errorMessage || pasteAndFill.state.value.summaryMessage
          ? 'alert'
          : 'status'
      "
    >
      <span class="base-grid__status-text">
        <template v-if="copyController.state.value.active">
          正在准备复制内容：{{ copyController.state.value.loadedRows }} /
          {{ copyController.state.value.totalRows }} 行
        </template>
        <template v-else-if="copyController.state.value.errorMessage">
          {{ copyController.state.value.errorMessage }}
        </template>
        <template v-else>
          {{ pasteAndFill.state.value.summaryMessage }}
        </template>
      </span>
      <BaseButton
        v-if="copyController.state.value.active"
        variant="ghost"
        size="sm"
        @click="copyController.cancelCopy"
      >
        取消
      </BaseButton>
      <BaseButton
        v-else-if="copyController.state.value.errorMessage"
        variant="ghost"
        size="sm"
        @click="copyController.dismissError"
      >
        关闭
      </BaseButton>
      <BaseButton
        v-else
        variant="ghost"
        size="sm"
        @click="pasteAndFill.clearIssues"
      >
        清除标注
      </BaseButton>
    </div>
    <div v-if="resolvedColumns.length === 0" class="base-grid__empty">
      <p>{{ emptyText }}</p>
    </div>
    <div
      v-else
      ref="viewportRef"
      class="base-grid__viewport"
      role="grid"
      aria-multiselectable="true"
      :tabindex="isActiveCellMounted ? -1 : 0"
      :aria-label="ariaLabel"
      :aria-rowcount="rowCount + 1"
      :aria-colcount="resolvedColumns.length + 1"
      @scroll="onViewportScroll"
      @wheel="onViewportWheel"
      @keydown="onViewportKeydown"
      @copy="onViewportCopy"
      @paste="onViewportPaste"
      @focusin="onViewportFocusIn"
      @focusout="onViewportFocusOut"
    >
      <div class="base-grid__header" role="rowgroup">
        <div
          class="base-grid__header-row"
          role="row"
          aria-rowindex="1"
          :style="{ width: `${horizontalMetrics.renderedRowWidth}px` }"
        >
          <div
            v-if="columnSplit.frozenLeftColumn && frozenLeftRegistration"
            class="base-grid__header-cell base-grid__header-cell--frozen-left"
            :class="{
              'base-grid__header-cell--numeric': frozenLeftRegistration.numeric,
            }"
            role="columnheader"
            aria-colindex="1"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            {{ columnSplit.frozenLeftColumn.label }}
          </div>

          <div
            class="base-grid__scroll-track"
            :style="{ minWidth: `${columnSplit.scrollableTotalWidth}px` }"
          >
            <div
              v-for="entry in virtualColumns"
              :key="entry.column.id"
              class="base-grid__header-cell base-grid__header-cell--virtual"
              :class="{
                'base-grid__header-cell--numeric': entry.registration.numeric,
              }"
              role="columnheader"
              :aria-colindex="entry.columnIndex + 1"
              :data-column-id="entry.column.id"
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              {{ entry.column.label }}
            </div>
          </div>

          <div
            class="base-grid__header-cell base-grid__header-cell--frozen-right"
            role="columnheader"
            :aria-colindex="resolvedColumns.length + 1"
            aria-label="操作"
            :style="{ width: `${columnSplit.actionColumnWidth}px` }"
          >
            <span aria-hidden="true">+</span>
          </div>
        </div>
      </div>

      <div
        class="base-grid__body"
        role="rowgroup"
        :style="{
          height: `${geometry.physicalTotalHeight}px`,
          width: `${horizontalMetrics.renderedRowWidth}px`,
        }"
        @mousedown="onBodyMouseDown"
        @dblclick="onBodyDoubleClick"
      >
        <div
          v-for="item in renderedRows"
          :key="item.slot.index"
          class="base-grid__row"
          :class="{ 'base-grid__row--editing': isRowEditing(item.record?.rowId) }"
          role="row"
          :aria-rowindex="item.slot.index + 2"
          :data-row-index="item.slot.index"
          :data-row-id="item.record?.rowId"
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
              'base-grid__cell--editing': editController.isEditingCell(
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              ),
            }"
            role="gridcell"
            aria-colindex="1"
            :tabindex="
              isGridCellActive(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )
                ? 0
                : -1
            "
            :aria-selected="
              isGridCellSelected(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id,
                0
              )
                ? 'true'
                : 'false'
            "
            :aria-readonly="
              !frozenLeftRegistration.editable || columnSplit.frozenLeftColumn.readonly
                ? 'true'
                : undefined
            "
            :data-row-index="item.slot.index"
            :data-row-id="item.record?.rowId"
            :data-column-id="columnSplit.frozenLeftColumn.id"
            :data-active="
              isGridCellActive(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )
                ? 'true'
                : undefined
            "
            :data-selected="
              isGridCellSelected(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id,
                0
              )
                ? 'true'
                : undefined
            "
            :data-fill-preview="isCellInFillPreview(item.slot.index, 0) ? 'true' : undefined"
            :data-issue="
              getCellIssue(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )
                ? 'true'
                : undefined
            "
            :title="
              getCellIssue(
                item.slot.index,
                item.record?.rowId ?? null,
                columnSplit.frozenLeftColumn.id
              )?.message ?? undefined
            "
            :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
          >
            <BaseGridCellEditor
              v-if="
                editController.session.value &&
                editController.isEditingCell(
                  item.record?.rowId ?? null,
                  columnSplit.frozenLeftColumn.id
                )
              "
              :draft="editController.session.value.draft"
              :input-mode="frozenLeftRegistration.inputMode"
              :align="frozenLeftRegistration.align"
              :error-message="editController.session.value.errorMessage"
              :submitting="editController.session.value.submitting"
              :field-label="columnSplit.frozenLeftColumn.label"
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
              @blur-outside="handleEditorBlurOutside"
            />
            <span
              v-else-if="props.rowHeight > 36 && !frozenLeftRegistration.numeric"
              class="base-grid__cell-clamp"
            >{{
              item.record
                ? frozenLeftRegistration.formatDisplay(
                    item.record.cells[columnSplit.frozenLeftColumn.id]
                  )
                : '…'
            }}</span>
            <template v-else>{{
              item.record
                ? frozenLeftRegistration.formatDisplay(
                    item.record.cells[columnSplit.frozenLeftColumn.id]
                  )
                : '…'
            }}</template>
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
                'base-grid__cell--editing': editController.isEditingCell(
                  item.record?.rowId ?? null,
                  entry.column.id
                ),
              }"
              role="gridcell"
              :aria-colindex="entry.columnIndex + 1"
              :tabindex="
                isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ? 0
                  : -1
              "
              :aria-selected="
                isGridCellSelected(
                  item.slot.index,
                  item.record?.rowId ?? null,
                  entry.column.id,
                  entry.columnIndex
                )
                  ? 'true'
                  : 'false'
              "
              :aria-readonly="entry.readonly ? 'true' : undefined"
              :data-row-index="item.slot.index"
              :data-row-id="item.record?.rowId"
              :data-column-id="entry.column.id"
              :data-active="
                isGridCellActive(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ? 'true'
                  : undefined
              "
              :data-selected="
                isGridCellSelected(
                  item.slot.index,
                  item.record?.rowId ?? null,
                  entry.column.id,
                  entry.columnIndex
                )
                  ? 'true'
                  : undefined
              "
              :data-fill-preview="
                isCellInFillPreview(item.slot.index, entry.columnIndex) ? 'true' : undefined
              "
              :data-issue="
                getCellIssue(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ? 'true'
                  : undefined
              "
              :title="
                getCellIssue(item.slot.index, item.record?.rowId ?? null, entry.column.id)
                  ?.message ?? undefined
              "
              :style="{
                width: `${entry.virtual.size}px`,
                transform: `translateX(${entry.offsetInTrack}px)`,
              }"
            >
              <BaseGridCellEditor
                v-if="
                  editController.session.value &&
                  editController.isEditingCell(item.record?.rowId ?? null, entry.column.id)
                "
                :draft="editController.session.value.draft"
                :input-mode="entry.registration.inputMode"
                :align="entry.registration.align"
                :error-message="editController.session.value.errorMessage"
                :submitting="editController.session.value.submitting"
                :field-label="entry.column.label"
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
                @blur-outside="handleEditorBlurOutside"
              />
              <span
                v-else-if="props.rowHeight > 36 && !entry.registration.numeric"
                class="base-grid__cell-clamp"
              >{{
                item.record
                  ? entry.registration.formatDisplay(item.record.cells[entry.column.id])
                  : ''
              }}</span>
              <template v-else>{{
                item.record
                  ? entry.registration.formatDisplay(item.record.cells[entry.column.id])
                  : ''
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
          />
        </div>
      </div>
    </div>
  </section>
</template>
