<script setup lang="ts">
import { CustomCheckbox, IconButton } from '@linnya/renderer-ui';
import { AddIcon, EyeIcon, LoadingIcon, MoreIcon, StopCircleIcon } from '@linnya/renderer-ui/icons';
import { shallowRef } from 'vue';
import {
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import { formatTaskMessage } from '../definitions/taskMessages';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { HorizontalScrollMetrics, SplitGridColumnsResult } from '../functions/columnLayout';
import type { FrozenColumnEntry, VirtualColumnEntry } from '../orchestration/useGridColumnLayout';
import type { GenerationHeaderState } from '../orchestration/useGridGeneration';
import type { ColumnDragState } from '../orchestration/useGridStructureOps';
import BaseGridColumnTypeIcon from './BaseGridColumnTypeIcon.vue';

const props = withDefaults(
  defineProps<{
    resolvedColumns: readonly BaseGridColumn[];
    columnSplit: SplitGridColumnsResult;
    frozenLeftEntries: readonly FrozenColumnEntry[];
    virtualColumns: readonly VirtualColumnEntry[];
    horizontalMetrics: HorizontalScrollMetrics;
    columnDrag: ColumnDragState | null;
    insertIndicator?: { readonly columnId: string; readonly side: 'left' | 'right' } | null;
    canResizeColumns: boolean;
    canReorderColumns: boolean;
    canHideColumns: boolean;
    canAddColumn?: boolean;
    addColumnActive?: boolean;
    hasColumnOperations?: boolean;
    hasColumnQueryActions?: boolean;
    hasGenerationPort?: boolean;
    hasTaskPort?: boolean;
    getGenerationHeaderState?: (column: BaseGridColumn) => GenerationHeaderState | null;
    hiddenColumnCount?: number;
    canRestoreHiddenColumns?: boolean;
    activeMenuColumnId?: string | null;
    rowSelectAllChecked?: boolean;
    rowSelectAllIndeterminate?: boolean;
    hasRowSelection?: boolean;
    totalDataRowCount?: number;
    hasRowReorderPort?: boolean;
    actionsLabel: string;
    translate?: GridTranslateFn;
  }>(),
  {
    insertIndicator: null,
    canAddColumn: false,
    addColumnActive: false,
    hasColumnOperations: false,
    hasColumnQueryActions: true,
    hasGenerationPort: false,
    hasTaskPort: false,
    getGenerationHeaderState: undefined,
    hiddenColumnCount: 0,
    canRestoreHiddenColumns: false,
    activeMenuColumnId: null,
    rowSelectAllChecked: false,
    rowSelectAllIndeterminate: false,
    hasRowSelection: false,
    totalDataRowCount: 0,
    hasRowReorderPort: false,
    translate: defaultGridMessageTranslate,
  }
);

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const emit = defineEmits<{
  resizeStart: [columnId: string, currentWidth: number, event: MouseEvent];
  resizeAutoFit: [columnId: string];
  reorderStart: [columnId: string, event: MouseEvent];
  openColumnMenu: [columnId: string, anchorEl: HTMLElement];
  openHiddenMenu: [anchorEl: HTMLElement];
  addColumn: [anchorEl: HTMLElement];
  stopGeneration: [columnId: string];
  toggleSelectAllRows: [];
}>();

// 仅在悬停、聚焦或菜单打开的单个列头挂载菜单按钮，避免横向滚动期间批量创建/销毁图标组件。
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

function shouldShowMenuTrigger(columnId: string, isTitleColumn: boolean): boolean {
  const hasAnyAction = isTitleColumn
    ? props.hasColumnOperations || props.hasGenerationPort || props.hasColumnQueryActions
    : props.hasColumnOperations ||
      props.canHideColumns ||
      props.hasGenerationPort ||
      props.hasColumnQueryActions;
  if (!hasAnyAction) return false;
  return interactiveColumnId.value === columnId || props.activeMenuColumnId === columnId;
}

function resolveGenState(column: BaseGridColumn): GenerationHeaderState | null {
  return props.getGenerationHeaderState ? props.getGenerationHeaderState(column) : null;
}

function hasVisibleGenState(column: BaseGridColumn): boolean {
  const state = resolveGenState(column);
  if (!state) return false;
  return state.isRunning || state.failedCount > 0 || state.staleCount > 0;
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

function onMenuButtonClick(columnId: string, event: MouseEvent): void {
  const trigger = event.currentTarget;
  if (trigger instanceof HTMLElement) {
    emit('openColumnMenu', columnId, trigger);
  }
}

function onHiddenMenuButtonClick(event: MouseEvent): void {
  const trigger = event.currentTarget;
  if (trigger instanceof HTMLElement) {
    emit('openHiddenMenu', trigger);
  }
}

function onAddColumnClick(event: MouseEvent): void {
  const trigger = event.currentTarget;
  if (trigger instanceof HTMLElement) {
    emit('addColumn', trigger);
  }
}

function insertIndicatorSide(columnId: string): 'left' | 'right' | undefined {
  if (!props.insertIndicator || props.insertIndicator.columnId !== columnId) return undefined;
  return props.insertIndicator.side;
}

function onHeaderContextMenu(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const headerCell = target.closest<HTMLElement>('.base-grid__header-cell[data-column-id]');
  const columnId = headerCell?.dataset.columnId;
  if (!headerCell || !columnId) return;
  const isTitle = columnId === props.columnSplit.frozenLeftColumn?.id;
  const hasAnyAction = isTitle
    ? props.hasColumnOperations || props.hasGenerationPort || props.hasColumnQueryActions
    : props.hasColumnOperations ||
      props.canHideColumns ||
      props.hasGenerationPort ||
      props.hasColumnQueryActions;
  if (!hasAnyAction) return;
  event.preventDefault();
  emit('openColumnMenu', columnId, headerCell);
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
    '.base-grid__header-cell--draggable[data-column-id]'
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
      @contextmenu="onHeaderContextMenu"
      @mouseover="updateInteractiveColumn"
      @focusin="updateInteractiveColumn"
      @mouseleave="clearInteractiveColumn"
    >
      <div
        v-if="columnSplit.rowNumberColumnWidth > 0"
        class="base-grid__header-cell base-grid__header-cell--row-number"
        role="columnheader"
        :aria-label="tGrid('base.grid.row.numberColumnAria')"
        data-header-row-number-cell="true"
        :style="{ width: `${columnSplit.rowNumberColumnWidth}px` }"
      >
        <span
          v-if="totalDataRowCount > 0"
          class="base-grid__header-select"
          :class="{
            'base-grid__header-select--visible':
              hasRowSelection || rowSelectAllChecked || rowSelectAllIndeterminate,
            'base-grid__header-select--indeterminate': rowSelectAllIndeterminate,
          }"
          @mousedown.stop
          @click.stop
        >
          <CustomCheckbox
            :model-value="rowSelectAllChecked"
            :class-names="{
              indicator: 'base-grid__header-select-indicator',
              checkIcon: 'base-grid__header-select-check-icon',
            }"
            :aria-label="
              rowSelectAllChecked
                ? tGrid('base.grid.row.deselectAllAria')
                : tGrid('base.grid.row.selectAllAria')
            "
            :aria-checked="
              rowSelectAllIndeterminate ? 'mixed' : rowSelectAllChecked ? 'true' : 'false'
            "
            data-row-select-all="true"
            @update:model-value="emit('toggleSelectAllRows')"
          />
        </span>
      </div>

      <div
        v-for="entry in frozenLeftEntries"
        :key="entry.column.id"
        class="base-grid__header-cell base-grid__header-cell--frozen-left"
        :class="{
          'base-grid__header-cell--frozen-last': entry.isLastFrozen,
          'base-grid__header-cell--numeric': entry.registration.numeric,
          'base-grid__header-cell--draggable': canReorderColumns && !entry.isTitleColumn,
          'base-grid__header-cell--dragging': columnDrag?.draggedColumnId === entry.column.id,
        }"
        role="columnheader"
        :aria-colindex="entry.columnIndex + 1"
        :data-column-id="entry.column.id"
        data-frozen="true"
        :data-frozen-last="entry.isLastFrozen ? 'true' : undefined"
        :data-drop-side="dropIndicatorSide(columnDrag, entry.column.id)"
        :data-insert-side="insertIndicatorSide(entry.column.id)"
        :style="{
          width: `${entry.column.width}px`,
          left: `${entry.stickyLeft}px`,
        }"
      >
        <BaseGridColumnTypeIcon
          :type="entry.column.type"
          class="base-grid__header-type-icon"
        />
        <span class="base-grid__header-label">{{ entry.column.label }}</span>
        <span
          v-if="!entry.isTitleColumn && hasVisibleGenState(entry.column)"
          class="base-grid-gen__header-meta"
          :data-generation-header="entry.column.id"
        >
          <template v-if="resolveGenState(entry.column)?.isRunning">
            <span
              class="base-grid-gen__header-pill"
              data-generation-header-progress="true"
              :data-generation-header-stopping="
                resolveGenState(entry.column)?.isStopping ? 'true' : undefined
              "
              :data-linnya-tooltip="
                resolveGenState(entry.column)?.isStopping
                  ? tGen('base.grid.generation.barStopping', {
                      count: resolveGenState(entry.column)?.inFlightCount ?? 0,
                    })
                  : undefined
              "
            >
              <LoadingIcon class="base-grid-gen__cell-spinner" aria-hidden="true" />
              {{
                tGen('base.grid.generation.headerProgress', {
                  done: resolveGenState(entry.column)?.completed ?? 0,
                  total: resolveGenState(entry.column)?.total ?? 0,
                })
              }}
            </span>
            <IconButton
              v-if="!resolveGenState(entry.column)?.isStopping"
              size="xs"
              variant="ghost"
              :label="tGen('base.grid.generation.headerStopAria', { column: entry.column.label })"
              data-col-action="gen-stop"
              :data-generation-header-stop="entry.column.id"
              @click.stop="emit('stopGeneration', entry.column.id)"
            >
              <StopCircleIcon />
            </IconButton>
          </template>
          <span
            v-else-if="(resolveGenState(entry.column)?.failedCount ?? 0) > 0"
            class="base-grid-gen__header-pill base-grid-gen__header-pill--error"
            :aria-label="
              tGen('base.grid.generation.headerFailedAria', {
                column: entry.column.label,
                count: resolveGenState(entry.column)?.failedCount ?? 0,
              })
            "
            :data-linnya-tooltip="
              tGen('base.grid.generation.headerFailedAria', {
                column: entry.column.label,
                count: resolveGenState(entry.column)?.failedCount ?? 0,
              })
            "
            data-generation-header-failed="true"
          >
            {{
              tGen('base.grid.generation.headerFailed', {
                count: resolveGenState(entry.column)?.failedCount ?? 0,
              })
            }}
          </span>
          <span
            v-else-if="(resolveGenState(entry.column)?.staleCount ?? 0) > 0"
            class="base-grid-gen__header-pill base-grid-gen__header-pill--warn"
            :aria-label="
              tGen('base.grid.generation.headerStaleAria', {
                column: entry.column.label,
                count: resolveGenState(entry.column)?.staleCount ?? 0,
              })
            "
            :data-linnya-tooltip="
              tGen('base.grid.generation.headerStaleAria', {
                column: entry.column.label,
                count: resolveGenState(entry.column)?.staleCount ?? 0,
              })
            "
            data-generation-header-stale="true"
          >
            {{
              tGen('base.grid.generation.headerStale', {
                count: resolveGenState(entry.column)?.staleCount ?? 0,
              })
            }}
          </span>
        </span>
        <span
          v-if="shouldShowMenuTrigger(entry.column.id, entry.isTitleColumn)"
          class="base-grid__header-actions"
        >
          <IconButton
            size="xs"
            variant="ghost"
            :label="tGrid('base.grid.column.menuAria', { column: entry.column.label })"
            data-col-action="menu"
            :data-column-id="entry.column.id"
            @click.stop="onMenuButtonClick(entry.column.id, $event)"
          >
            <MoreIcon />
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

      <div
        class="base-grid__scroll-track"
        :style="{ flex: '0 0 auto', width: `${columnSplit.scrollableTotalWidth}px` }"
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
          :data-insert-side="insertIndicatorSide(entry.column.id)"
          :style="{
            width: `${entry.virtual.size}px`,
            transform: `translateX(${entry.offsetInTrack}px)`,
          }"
        >
          <BaseGridColumnTypeIcon
            :type="entry.column.type"
            class="base-grid__header-type-icon"
          />
          <span class="base-grid__header-label">{{ entry.column.label }}</span>
          <span
            v-if="hasVisibleGenState(entry.column)"
            class="base-grid-gen__header-meta"
            :data-generation-header="entry.column.id"
          >
            <template v-if="resolveGenState(entry.column)?.isRunning">
              <span
                class="base-grid-gen__header-pill"
                data-generation-header-progress="true"
                :data-generation-header-stopping="
                  resolveGenState(entry.column)?.isStopping ? 'true' : undefined
                "
                :data-linnya-tooltip="
                  resolveGenState(entry.column)?.isStopping
                    ? tGen('base.grid.generation.barStopping', {
                        count: resolveGenState(entry.column)?.inFlightCount ?? 0,
                      })
                    : undefined
                "
              >
                <LoadingIcon class="base-grid-gen__cell-spinner" aria-hidden="true" />
                {{
                  tGen('base.grid.generation.headerProgress', {
                    done: resolveGenState(entry.column)?.completed ?? 0,
                    total: resolveGenState(entry.column)?.total ?? 0,
                  })
                }}
              </span>
              <IconButton
                v-if="!resolveGenState(entry.column)?.isStopping"
                size="xs"
                variant="ghost"
                :label="tGen('base.grid.generation.headerStopAria', { column: entry.column.label })"
                data-col-action="gen-stop"
                :data-generation-header-stop="entry.column.id"
                @click.stop="emit('stopGeneration', entry.column.id)"
              >
                <StopCircleIcon />
              </IconButton>
            </template>
            <span
              v-else-if="(resolveGenState(entry.column)?.failedCount ?? 0) > 0"
              class="base-grid-gen__header-pill base-grid-gen__header-pill--error"
              :aria-label="
                tGen('base.grid.generation.headerFailedAria', {
                  column: entry.column.label,
                  count: resolveGenState(entry.column)?.failedCount ?? 0,
                })
              "
              :data-linnya-tooltip="
                tGen('base.grid.generation.headerFailedAria', {
                  column: entry.column.label,
                  count: resolveGenState(entry.column)?.failedCount ?? 0,
                })
              "
              data-generation-header-failed="true"
            >
              {{
                tGen('base.grid.generation.headerFailed', {
                  count: resolveGenState(entry.column)?.failedCount ?? 0,
                })
              }}
            </span>
            <span
              v-else-if="(resolveGenState(entry.column)?.staleCount ?? 0) > 0"
              class="base-grid-gen__header-pill base-grid-gen__header-pill--warn"
              :aria-label="
                tGen('base.grid.generation.headerStaleAria', {
                  column: entry.column.label,
                  count: resolveGenState(entry.column)?.staleCount ?? 0,
                })
              "
              :data-linnya-tooltip="
                tGen('base.grid.generation.headerStaleAria', {
                  column: entry.column.label,
                  count: resolveGenState(entry.column)?.staleCount ?? 0,
                })
              "
              data-generation-header-stale="true"
            >
              {{
                tGen('base.grid.generation.headerStale', {
                  count: resolveGenState(entry.column)?.staleCount ?? 0,
                })
              }}
            </span>
          </span>
          <span
            v-if="shouldShowMenuTrigger(entry.column.id, false)"
            class="base-grid__header-actions"
          >
            <IconButton
              size="xs"
              variant="ghost"
              :label="tGrid('base.grid.column.menuAria', { column: entry.column.label })"
              data-col-action="menu"
              :data-column-id="entry.column.id"
              @click.stop="onMenuButtonClick(entry.column.id, $event)"
            >
              <MoreIcon />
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
        v-if="columnSplit.addColumnWidth > 0"
        class="base-grid__header-cell base-grid__header-cell--add-end"
        role="columnheader"
        :aria-colindex="resolvedColumns.length + 1"
        :aria-label="actionsLabel"
        data-header-add-column-cell="true"
        :style="{ width: `${columnSplit.addColumnWidth}px` }"
      >
        <IconButton
          v-if="canRestoreHiddenColumns && hiddenColumnCount > 0"
          size="xs"
          variant="ghost"
          :label="tGrid('base.grid.column.restoreHiddenAria', { count: hiddenColumnCount })"
          data-col-action="restore-hidden"
          @click.stop="onHiddenMenuButtonClick"
        >
          <EyeIcon :visible="true" />
        </IconButton>
        <IconButton
          v-if="canAddColumn"
          size="xs"
          variant="ghost"
          :active="addColumnActive"
          :label="tGrid('base.grid.column.addAria')"
          data-col-action="add-column"
          @click.stop="onAddColumnClick"
        >
          <AddIcon />
        </IconButton>
        <span
          v-else-if="!hasTaskPort && !(canRestoreHiddenColumns && hiddenColumnCount > 0)"
          aria-hidden="true"
          >+</span
        >
      </div>

      <div
        v-if="hasTaskPort && columnSplit.taskColumnWidth > 0"
        class="base-grid__header-cell base-grid__header-cell--task-end"
        role="columnheader"
        :aria-colindex="resolvedColumns.length + 2"
        :aria-label="formatTaskMessage(translate, 'base.grid.task.headerLabel')"
        :data-task-column-sticky="String(columnSplit.isActionColumnSticky)"
        :style="{ width: `${columnSplit.taskColumnWidth}px` }"
      >
        <span class="base-grid-task__header-label">
          {{ formatTaskMessage(translate, 'base.grid.task.headerLabel') }}
        </span>
      </div>
    </div>
  </div>
</template>
