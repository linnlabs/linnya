<script setup lang="ts">
import type { BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import {
  BaseButton,
  CustomSelect,
  DropdownPanel,
  IconButton,
  NavList,
  NavListItem,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { AddIcon, CheckmarkIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  MAX_VIEW_SORTS,
  buildBaseViewOrder,
  isColumnGroupable,
  isColumnSortable,
} from '../functions/gridViewQuery';

const props = withDefaults(
  defineProps<{
    mode: 'sort' | 'group';
    anchorEl: HTMLElement;
    columns: readonly BaseGridColumn[];
    sorts: readonly BaseSort[];
    group: BaseView['group'];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:order': [order: BaseViewOrder];
  'update:group': [group: BaseView['group']];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 6,
    padding: 12,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

function onDocumentMouseDown(event: MouseEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  emit('close');
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('close'),
});

const sortableColumns = computed(() => props.columns.filter(col => isColumnSortable(col.type)));
const groupableColumns = computed(() => props.columns.filter(col => isColumnGroupable(col.type)));

const directionOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'asc', label: tGrid('base.grid.sort.asc') },
  { value: 'desc', label: tGrid('base.grid.sort.desc') },
]);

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
    .map(col => ({ value: col.id, label: col.label }));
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
    idx === index ? { columnId: item.columnId, direction } : item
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

function selectGroupColumn(columnId: string | null): void {
  emit('update:group', columnId ? { columnId } : null);
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid-toolbar__popover"
      :class="mode === 'sort' ? 'base-grid-toolbar__popover--sort' : 'base-grid-toolbar__popover--group'"
      :style="panelStyle"
      :data-toolbar-popover="mode"
    >
      <template v-if="mode === 'sort'">
        <div v-if="sorts.length === 0" class="base-grid-toolbar__popover-empty">
          {{ tGrid('base.grid.sort.empty') }}
        </div>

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
              :options="directionOptions"
              use-portal-to-body
              @update:model-value="updateSortDirection(idx, $event)"
            />
            <IconButton
              size="xs"
              variant="ghost"
              :label="tGrid('base.grid.sort.removeAria')"
              data-sort-remove="true"
              @click="removeSort(idx)"
            >
              <DeleteIcon />
            </IconButton>
          </div>
        </div>

        <div class="base-grid-toolbar__popover-foot">
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="!canAddSort"
            data-sort-add="true"
            @click="addSort"
          >
            <template #icon><AddIcon /></template>
            {{ tGrid('base.grid.sort.add') }}
          </BaseButton>
          <span v-if="sorts.length >= MAX_VIEW_SORTS" class="base-grid-toolbar__popover-hint">
            {{ tGrid('base.grid.sort.limitHint') }}
          </span>
          <BaseButton
            v-else-if="sorts.length > 0"
            size="sm"
            variant="ghost"
            data-sort-clear="true"
            @click="clearSorts"
          >
            {{ tGrid('base.grid.toolbar.clearAll') }}
          </BaseButton>
        </div>
      </template>

      <template v-else>
        <div class="base-grid-toolbar__popover-head">
          <span class="base-grid-toolbar__popover-label">{{ tGrid('base.grid.group.fieldLabel') }}</span>
        </div>
        <NavList role="listbox">
          <NavListItem
            role="option"
            :selected="!group"
            data-group-option="none"
            @click="selectGroupColumn(null)"
          >
            {{ tGrid('base.grid.group.none') }}
            <template #trailing>
              <CheckmarkIcon v-if="!group" />
            </template>
          </NavListItem>
          <NavListItem
            v-for="col in groupableColumns"
            :key="col.id"
            role="option"
            :selected="group?.columnId === col.id"
            :data-group-option="col.id"
            @click="selectGroupColumn(col.id)"
          >
            {{ col.label }}
            <template #trailing>
              <CheckmarkIcon v-if="group?.columnId === col.id" />
            </template>
          </NavListItem>
        </NavList>
      </template>
    </DropdownPanel>
  </Teleport>
</template>
