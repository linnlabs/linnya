<script setup lang="ts">
import { IconButton } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { shallowRef } from 'vue';
import type { GridCellEditorRegistration } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { HorizontalScrollMetrics, SplitGridColumnsResult } from '../functions/columnLayout';
import type { VirtualColumnEntry } from '../orchestration/useGridColumnLayout';
import type { ColumnDragState } from '../orchestration/useGridStructureOps';

const props = withDefaults(
  defineProps<{
    resolvedColumns: readonly BaseGridColumn[];
    columnSplit: SplitGridColumnsResult;
    frozenLeftRegistration: GridCellEditorRegistration | null;
    virtualColumns: readonly VirtualColumnEntry[];
    horizontalMetrics: HorizontalScrollMetrics;
    columnDrag: ColumnDragState | null;
    canResizeColumns: boolean;
    canReorderColumns: boolean;
    canHideColumns: boolean;
    actionsLabel: string;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const emit = defineEmits<{
  resizeStart: [columnId: string, currentWidth: number, event: MouseEvent];
  resizeAutoFit: [columnId: string];
  reorderStart: [columnId: string, event: MouseEvent];
  hideColumn: [columnId: string];
}>();

// 仅在悬停或聚焦的单个列头挂载隐藏按钮，避免横向滚动期间批量创建/销毁按钮与图标组件。
const interactiveColumnId = shallowRef<string | null>(null);

function dropIndicatorSide(
  drag: ColumnDragState | null,
  columnId: string
): 'before' | 'after' | undefined {
  if (!drag || drag.targetColumnId !== columnId || drag.draggedColumnId === columnId) {
    return undefined;
  }
  return drag.placement;
}

function updateInteractiveColumn(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const headerCell = target.closest<HTMLElement>('.base-grid__header-cell[data-column-id]');
  interactiveColumnId.value = headerCell?.dataset.columnId ?? null;
}

function clearInteractiveColumn(): void {
  interactiveColumnId.value = null;
}

function onHeaderMouseDown(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest('[data-col-action]')) return;

  const resizeHandle = target.closest<HTMLElement>('[data-col-resize-handle="true"]');
  if (resizeHandle && resizeHandle.dataset.columnId) {
    if (!props.canResizeColumns) return;
    const colId = resizeHandle.dataset.columnId;
    const headerCell = resizeHandle.closest<HTMLElement>('.base-grid__header-cell');
    const width = headerCell ? Math.round(headerCell.getBoundingClientRect().width) : 140;
    event.preventDefault();
    event.stopPropagation();
    emit('resizeStart', colId, width, event);
    return;
  }

  if (!props.canReorderColumns) return;
  const headerCell = target.closest<HTMLElement>(
    '.base-grid__header-cell--virtual[data-column-id]'
  );
  if (headerCell && headerCell.dataset.columnId) {
    emit('reorderStart', headerCell.dataset.columnId, event);
  }
}

function onHeaderDoubleClick(event: MouseEvent): void {
  if (!props.canResizeColumns) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const resizeHandle = target.closest<HTMLElement>('[data-col-resize-handle="true"]');
  if (resizeHandle && resizeHandle.dataset.columnId) {
    event.preventDefault();
    event.stopPropagation();
    emit('resizeAutoFit', resizeHandle.dataset.columnId);
  }
}
</script>

<template>
  <div class="base-grid__header" role="rowgroup">
    <div
      class="base-grid__header-row"
      role="row"
      aria-rowindex="1"
      :style="{ width: `${horizontalMetrics.renderedRowWidth}px` }"
      @mousedown="onHeaderMouseDown"
      @dblclick="onHeaderDoubleClick"
      @mouseover="updateInteractiveColumn"
      @focusin="updateInteractiveColumn"
      @mouseleave="clearInteractiveColumn"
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
        :data-drop-side="dropIndicatorSide(columnDrag, columnSplit.frozenLeftColumn.id)"
        :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
      >
        <span class="base-grid__header-label">{{ columnSplit.frozenLeftColumn.label }}</span>
        <span
          v-if="canResizeColumns"
          class="base-grid__col-resize-handle"
          data-col-resize-handle="true"
          :data-column-id="columnSplit.frozenLeftColumn.id"
          role="separator"
          aria-orientation="vertical"
          :aria-label="
            tGrid('base.grid.column.resizeAria', { column: columnSplit.frozenLeftColumn.label })
          "
        />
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
            'base-grid__header-cell--draggable': canReorderColumns,
            'base-grid__header-cell--dragging': columnDrag?.draggedColumnId === entry.column.id,
          }"
          role="columnheader"
          :aria-colindex="entry.columnIndex + 1"
          :data-column-id="entry.column.id"
          :data-drop-side="dropIndicatorSide(columnDrag, entry.column.id)"
          :style="{
            width: `${entry.virtual.size}px`,
            transform: `translateX(${entry.offsetInTrack}px)`,
          }"
        >
          <span class="base-grid__header-label">{{ entry.column.label }}</span>
          <span
            v-if="canHideColumns && interactiveColumnId === entry.column.id"
            class="base-grid__header-actions"
          >
            <IconButton
              size="xs"
              variant="ghost"
              :label="tGrid('base.grid.column.hideAria', { column: entry.column.label })"
              data-col-action="hide"
              :data-column-id="entry.column.id"
              @click.stop="emit('hideColumn', entry.column.id)"
            >
              <CloseIcon />
            </IconButton>
          </span>
          <span
            v-if="canResizeColumns"
            class="base-grid__col-resize-handle"
            data-col-resize-handle="true"
            :data-column-id="entry.column.id"
            role="separator"
            aria-orientation="vertical"
            :aria-label="tGrid('base.grid.column.resizeAria', { column: entry.column.label })"
          />
        </div>
      </div>

      <div
        class="base-grid__header-cell base-grid__header-cell--frozen-right"
        role="columnheader"
        :aria-colindex="resolvedColumns.length + 1"
        :aria-label="actionsLabel"
        :style="{ width: `${columnSplit.actionColumnWidth}px` }"
      >
        <span aria-hidden="true">+</span>
      </div>
    </div>
  </div>
</template>
