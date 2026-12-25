<script setup lang="ts">
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import type { BaseSort, BaseViewOrder } from '@plugin/base/shared';
import BaseToolbarPanel from '../../../shared/ui/BaseToolbarPanel.vue';
import {
  BaseButton,
  CustomSelect,
  IconButton,
  PopoverText,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { computed, ref } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { columnSortLabels } from '../functions/columnMenuRegistry';
import {
  MAX_VIEW_SORTS,
  buildBaseViewOrder,
  isColumnSortable,
} from '../functions/gridViewQuery';

const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    columns: readonly BaseGridColumn[];
    sorts: readonly BaseSort[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:order': [order: BaseViewOrder];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);

useBasePopoverPress({
  boundaries: () => [props.anchorEl, floatingEl.value],
  onOutside: () => emit('close'),
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('close'),
});

const sortableColumns = computed(() => props.columns.filter(col => isColumnSortable(col.type)));

// 方向的说法随这一行选的列换（例如日期是“最早 → 最晚”），与列头菜单取自同一张按类型登记的表。
function directionOptionsFor(columnId: string): readonly CustomSelectOption[] {
  const column = props.columns.find(col => col.id === columnId);
  const labels = column ? columnSortLabels(column.type, props.translate) : null;
  if (!labels) return [];
  return [
    { value: 'asc', text: labels.asc },
    { value: 'desc', text: labels.desc },
  ];
}

const nextAvailableSortColumn = computed(() => {
  const used = new Set(props.sorts.map(s => s.columnId));
  return sortableColumns.value.find(col => !used.has(col.id)) ?? null;
});

const canAddSort = computed(
  () => props.sorts.length < MAX_VIEW_SORTS && nextAvailableSortColumn.value !== null
);

function sortColumnOptionsFor(currentColId: string): readonly CustomSelectOption[] {
  const usedByOthers = new Set(props.sorts.map(s => s.columnId).filter(id => id !== currentColId));
  return sortableColumns.value
    .filter(col => !usedByOthers.has(col.id))
    .map(col => ({ value: col.id, text: col.label }));
}

function addSort(): void {
  const candidate = nextAvailableSortColumn.value;
  if (!candidate || props.sorts.length >= MAX_VIEW_SORTS) return;
  emit(
    'update:order',
    buildBaseViewOrder([...props.sorts, { columnId: candidate.id, direction: 'asc' }], props.columns)
  );
}

function updateSortColumn(index: number, nextColId: CustomSelectOptionValue): void {
  const next: BaseSort[] = props.sorts.map((item, idx) =>
    idx === index ? { columnId: String(nextColId), direction: item.direction } : item
  );
  emit('update:order', buildBaseViewOrder(next, props.columns));
}

function updateSortDirection(index: number, nextDir: CustomSelectOptionValue): void {
  const direction: BaseSort['direction'] = String(nextDir) === 'desc' ? 'desc' : 'asc';
  const next: BaseSort[] = props.sorts.map((item, idx) =>
    idx === index ? { ...item, direction } : item
  );
  emit('update:order', buildBaseViewOrder(next, props.columns));
}

function removeSort(index: number): void {
  emit(
    'update:order',
    buildBaseViewOrder(
      props.sorts.filter((_, idx) => idx !== index),
      props.columns
    )
  );
}

function clearSorts(): void {
  emit('update:order', { hasSort: false, sorts: [] });
}
</script>

<template>
  <BaseToolbarPanel
    ref="panelRef"
    :anchor-el="anchorEl"
    class="base-grid-toolbar__popover--sort"
    data-toolbar-popover="sort"
  >
    <PopoverText v-if="sorts.length === 0" kind="empty" as="p">
      {{ tGrid('base.grid.sort.empty') }}
    </PopoverText>

    <div v-else class="base-grid-toolbar__sort-list">
      <div
        v-for="(item, idx) in sorts"
        :key="item.columnId"
        class="base-grid-toolbar__sort-row"
        :data-sort-column-id="item.columnId"
      >
        <CustomSelect
          class="base-grid-toolbar__sort-col"
          :model-value="item.columnId"
          :options="sortColumnOptionsFor(item.columnId)"
          use-portal-to-body
          @update:model-value="updateSortColumn(idx, $event)"
        />
        <CustomSelect
          class="base-grid-toolbar__sort-dir"
          :model-value="item.direction"
          :options="directionOptionsFor(item.columnId)"
          use-portal-to-body
          @update:model-value="updateSortDirection(idx, $event)"
        />
        <IconButton
          size="xs"
          variant="ghost"
          tone="danger"
          :label="tGrid('base.grid.sort.removeAria')"
          data-sort-remove="true"
          @click="removeSort(idx)"
        >
          <DeleteIcon />
        </IconButton>
      </div>
    </div>

    <template #footer>
      <BaseButton
        size="sm"
        variant="plain"
        :disabled="!canAddSort"
        data-sort-add="true"
        @click="addSort"
      >
        <template #icon><AddIcon /></template>
        {{ tGrid('base.grid.sort.add') }}
      </BaseButton>
      <PopoverText v-if="sorts.length >= MAX_VIEW_SORTS" kind="note" as="span">
        {{ tGrid('base.grid.sort.limitHint') }}
      </PopoverText>
      <BaseButton
        v-else-if="sorts.length > 0"
        size="sm"
        variant="plain"
        tone="danger"
        data-sort-clear="true"
        @click="clearSorts"
      >
        {{ tGrid('base.grid.toolbar.clearAll') }}
      </BaseButton>
    </template>
  </BaseToolbarPanel>
</template>
