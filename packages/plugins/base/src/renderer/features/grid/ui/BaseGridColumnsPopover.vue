<script setup lang="ts">
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import type { BaseView } from '@plugin/base/shared';
import BaseToolbarPanel from '../../../shared/ui/BaseToolbarPanel.vue';
import {
  BaseButton,
  CustomCheckbox,
  PopoverList,
  PopoverRow,
  PopoverText,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { DragHandleIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  buildColumnVisibilityList,
  reorderVisibleColumnInLayout,
  showAllColumnsInLayout,
  toggleVisibleColumnInLayout,
  type GridColumnVisibilityEntry,
} from '../functions/gridVisibleColumns';
import BaseGridColumnTypeIcon from './BaseGridColumnTypeIcon.vue';
import { columnKindOf } from '../functions/taskColumns';

const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    columns: readonly BaseGridColumn[];
    visibleColumnIds: readonly string[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:visibleColumns': [visibleColumns: BaseView['visibleColumns']];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const listRef = ref<InstanceType<typeof PopoverList> | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);

const entries = computed(() => buildColumnVisibilityList(props.columns, props.visibleColumnIds));
const hiddenCount = computed(() => entries.value.filter(item => !item.visible).length);

interface ColumnDragState {
  readonly draggedId: string;
  readonly targetId: string;
  readonly placement: 'before' | 'after';
}

const dragState = shallowRef<ColumnDragState | null>(null);

function cleanupDragListeners(): void {
  if (typeof window === 'undefined') return;
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerCancel);
}

function resolveDropTargetFromY(clientY: number, draggedId: string): ColumnDragState | null {
  const container = listRef.value?.element;
  if (!container) return null;
  const rows = Array.from(
    container.querySelectorAll<HTMLElement>('[data-columns-panel-row="true"][data-column-visible="true"]')
  );
  if (rows.length <= 1) return null;
  // 跳过首位标题列，只能落在索引 >= 1 的可见列位置。
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const id = row.dataset.columnId;
    if (!id) continue;
    const rect = row.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    if (clientY < midY) {
      return { draggedId, targetId: id, placement: 'before' };
    }
  }
  const lastRow = rows[rows.length - 1];
  const lastId = lastRow?.dataset.columnId;
  if (!lastId) return null;
  return { draggedId, targetId: lastId, placement: 'after' };
}

function onWindowPointerMove(event: PointerEvent): void {
  const cur = dragState.value;
  if (!cur) return;
  const next = resolveDropTargetFromY(event.clientY, cur.draggedId);
  if (next) dragState.value = next;
}

function onWindowPointerUp(): void {
  const cur = dragState.value;
  dragState.value = null;
  cleanupDragListeners();
  if (!cur || cur.draggedId === cur.targetId) return;
  const updated = reorderVisibleColumnInLayout(
    props.columns,
    props.visibleColumnIds,
    cur.draggedId,
    cur.targetId,
    cur.placement
  );
  if (updated) {
    emit('update:visibleColumns', updated);
  }
}

function onWindowPointerCancel(): void {
  dragState.value = null;
  cleanupDragListeners();
}

function onDragHandlePointerDown(entry: GridColumnVisibilityEntry, event: PointerEvent): void {
  if (event.button !== 0 || !entry.visible || entry.locked) return;
  event.preventDefault();
  event.stopPropagation();
  dragState.value = {
    draggedId: entry.column.id,
    targetId: entry.column.id,
    placement: 'before',
  };
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerCancel);
}

function onRowKeydown(entry: GridColumnVisibilityEntry, event: KeyboardEvent): void {
  if (!event.altKey || !entry.visible || entry.locked) return;
  const visibleEntries = entries.value.filter(item => item.visible);
  const idx = entry.visibleIndex;
  if (event.key === 'ArrowUp' && idx > 1) {
    event.preventDefault();
    const target = visibleEntries[idx - 1];
    if (!target) return;
    const updated = reorderVisibleColumnInLayout(
      props.columns,
      props.visibleColumnIds,
      entry.column.id,
      target.column.id,
      'before'
    );
    if (updated) emit('update:visibleColumns', updated);
  } else if (event.key === 'ArrowDown' && idx >= 1 && idx < visibleEntries.length - 1) {
    event.preventDefault();
    const target = visibleEntries[idx + 1];
    if (!target) return;
    const updated = reorderVisibleColumnInLayout(
      props.columns,
      props.visibleColumnIds,
      entry.column.id,
      target.column.id,
      'after'
    );
    if (updated) emit('update:visibleColumns', updated);
  }
}

function toggleColumn(columnId: string): void {
  const updated = toggleVisibleColumnInLayout(props.columns, props.visibleColumnIds, columnId);
  if (updated) emit('update:visibleColumns', updated);
}

function showAllColumns(): void {
  const updated = showAllColumnsInLayout(props.columns, props.visibleColumnIds);
  if (updated) emit('update:visibleColumns', updated);
}

function dropSideFor(columnId: string): 'before' | 'after' | undefined {
  const cur = dragState.value;
  if (!cur || cur.targetId !== columnId || cur.draggedId === columnId) return undefined;
  return cur.placement;
}

useBasePopoverPress({
  active: () => !dragState.value,
  boundaries: () => [props.anchorEl, floatingEl.value],
  onOutside: () => emit('close'),
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => {
    emit('close');
    if (props.anchorEl.isConnected) {
      props.anchorEl.focus({ preventScroll: true });
    }
  },
});

onBeforeUnmount(() => {
  cleanupDragListeners();
});
</script>

<template>
  <BaseToolbarPanel
    ref="panelRef"
    :anchor-el="anchorEl"
    class="base-grid-toolbar__popover--columns"
    data-toolbar-popover="columns"
  >
    <template #header>
      <PopoverText kind="label" as="span">
        {{ tGrid('base.grid.toolbar.columnsTitle') }}
      </PopoverText>
      <BaseButton
        v-if="hiddenCount > 0"
        size="sm"
        variant="plain"
        data-columns-show-all="true"
        @click="showAllColumns"
      >
        {{ tGrid('base.grid.toolbar.columnsShowAll') }}
      </BaseButton>
    </template>

    <PopoverList ref="listRef" class="base-grid-toolbar__columns-list" role="list">
      <PopoverRow
        v-for="entry in entries"
        :key="entry.column.id"
        as="div"
        class="base-grid-toolbar__columns-row"
        :class="{
          'base-grid-toolbar__columns-row--dragging': dragState?.draggedId === entry.column.id,
          'base-grid-toolbar__columns-row--hidden': !entry.visible,
        }"
        role="listitem"
        data-columns-panel-row="true"
        :data-column-id="entry.column.id"
        :data-column-visible="entry.visible ? 'true' : 'false'"
        :data-column-drop-side="dropSideFor(entry.column.id)"
        @keydown="onRowKeydown(entry, $event)"
      >
        <template #leading>
          <span
            class="base-grid-toolbar__columns-drag"
            :class="{
              'base-grid-toolbar__columns-drag--disabled': !entry.visible || entry.locked,
            }"
            :tabindex="entry.visible && !entry.locked ? 0 : -1"
            :aria-label="
              entry.visible && !entry.locked
                ? tGrid('base.grid.toolbar.columnsDragAria', { column: entry.column.label })
                : undefined
            "
            :data-columns-drag-handle="entry.column.id"
            @pointerdown="onDragHandlePointerDown(entry, $event)"
          >
            <DragHandleIcon aria-hidden="true" />
          </span>
        </template>

        <label class="base-grid-toolbar__columns-toggle">
          <CustomCheckbox
            :model-value="entry.visible"
            :disabled="entry.locked"
            :data-columns-checkbox="entry.column.id"
            @update:model-value="toggleColumn(entry.column.id)"
          />
          <BaseGridColumnTypeIcon :type="columnKindOf(entry.column)" class="base-grid-toolbar__columns-icon" />
          <span class="base-grid-toolbar__columns-name">{{ entry.column.label }}</span>
        </label>

        <template v-if="entry.locked" #trailing>
          {{ tGrid('base.grid.toolbar.columnsPinned') }}
        </template>
      </PopoverRow>
    </PopoverList>
  </BaseToolbarPanel>
</template>
