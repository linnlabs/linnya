<script setup lang="ts">
import type { BaseView } from '@plugin/base/shared';
import {
  BaseButton,
  CustomCheckbox,
  DropdownPanel,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { DragHandleIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, type CSSProperties } from 'vue';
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
const listRef = ref<HTMLDivElement | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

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
  const container = listRef.value;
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

function onDocumentMouseDown(event: MouseEvent): void {
  if (dragState.value) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  emit('close');
}

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => {
    emit('close');
    if (props.anchorEl.isConnected) {
      props.anchorEl.focus({ preventScroll: true });
    }
  },
});

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
  cleanupDragListeners();
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid-toolbar__popover base-grid-toolbar__popover--columns"
      :style="panelStyle"
      data-toolbar-popover="columns"
    >
      <div class="base-grid-toolbar__columns-head">
        <span class="base-grid-toolbar__columns-title">
          {{ tGrid('base.grid.toolbar.columnsTitle') }}
        </span>
        <BaseButton
          v-if="hiddenCount > 0"
          size="sm"
          variant="ghost"
          data-columns-show-all="true"
          @click="showAllColumns"
        >
          {{ tGrid('base.grid.toolbar.columnsShowAll') }}
        </BaseButton>
      </div>

      <div ref="listRef" class="base-grid-toolbar__columns-list" role="list">
        <div
          v-for="entry in entries"
          :key="entry.column.id"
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

          <label class="base-grid-toolbar__columns-toggle">
            <CustomCheckbox
              :model-value="entry.visible"
              :disabled="entry.locked"
              :data-columns-checkbox="entry.column.id"
              @update:model-value="toggleColumn(entry.column.id)"
            />
            <BaseGridColumnTypeIcon
              :type="entry.column.type"
              class="base-grid-toolbar__columns-type-icon"
            />
            <span class="base-grid-toolbar__columns-label">{{ entry.column.label }}</span>
          </label>

          <span v-if="entry.locked" class="base-grid-toolbar__columns-lock">
            {{ tGrid('base.grid.toolbar.columnsPinned') }}
          </span>
        </div>
      </div>
    </DropdownPanel>
  </Teleport>
</template>
