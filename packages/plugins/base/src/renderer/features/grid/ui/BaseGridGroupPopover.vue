<script setup lang="ts">
import { BASE_GROUP_ORDERS, type BaseView } from '@plugin/base/shared';
import {
  BaseButton,
  CustomSelect,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { computed, ref } from 'vue';
import { useBasePopoverPress } from '../../../shared/orchestration/useBasePopoverPress';
import BaseToolbarPanel from '../../../shared/ui/BaseToolbarPanel.vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { columnSortLabels } from '../functions/columnMenuRegistry';
import { groupFieldOptions } from './groupFieldOptions';

/** 已分组时工具条“分组”按钮打开的面板：换列、组的顺序、日期粒度、全部折叠与展开都在这里。 */
const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    columns: readonly BaseGridColumn[];
    group: NonNullable<BaseView['group']>;
    translate?: GridTranslateFn;
  }>(),
  { translate: defaultGridMessageTranslate }
);

const emit = defineEmits<{
  'update:group': [group: BaseView['group']];
  collapseAll: [];
  expandAll: [];
  close: [];
}>();

function tGrid(key: GridMessageKey): string {
  return formatGridMessage(props.translate, key);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
useBasePopoverPress({
  boundaries: () => [props.anchorEl, panelRef.value?.element ?? null],
  onOutside: () => emit('close'),
});
useEscapeLayer({ active: computed(() => true), onEscape: () => emit('close') });

const column = computed(() => props.columns.find(item => item.id === props.group.columnId) ?? null);
const isDate = computed(() => column.value?.type === 'date' || column.value?.type === 'datetime');
const fieldOptions = computed(() => groupFieldOptions(props.columns, props.translate));

// 多选与单选一样按选项的先后排；columnSortLabels 没有登记多选，因为多选列不能排序。
const orderOptions = computed<readonly CustomSelectOption[]>(() => {
  const type = column.value?.type;
  const labels = type
    ? columnSortLabels(type === 'multi_select' ? 'select' : type, props.translate)
    : null;
  return [
    ...(labels
      ? [
          { value: 'asc', text: labels.asc },
          { value: 'desc', text: labels.desc },
        ]
      : []),
    { value: 'count', text: tGrid('base.grid.group.orderCount') },
  ];
});
const unitOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'day', text: tGrid('base.grid.group.dateUnitDay') },
  { value: 'week', text: tGrid('base.grid.group.dateUnitWeek') },
  { value: 'month', text: tGrid('base.grid.group.dateUnitMonth') },
]);

function selectField(value: CustomSelectOptionValue): void {
  emit('update:group', { columnId: String(value) });
}
function selectUnit(value: CustomSelectOptionValue): void {
  const dateUnit = value === 'week' || value === 'month' ? value : 'day';
  emit('update:group', { ...props.group, dateUnit });
}
function selectOrder(value: CustomSelectOptionValue): void {
  const order = BASE_GROUP_ORDERS.find(item => item === value);
  if (order) emit('update:group', { ...props.group, order });
}
function clearGroup(): void {
  emit('update:group', null);
  emit('close');
}
</script>

<template>
  <BaseToolbarPanel
    ref="panelRef"
    :anchor-el="anchorEl"
    class="base-grid-toolbar__popover--group"
    data-toolbar-popover="group"
  >
    <div class="base-grid-toolbar__group-form">
      <span class="base-grid-toolbar__group-label">{{ tGrid('base.grid.group.field') }}</span>
      <CustomSelect
        :model-value="group.columnId"
        :options="fieldOptions"
        searchable
        use-portal-to-body
        data-group-field="true"
        @update:model-value="selectField"
      />
      <template v-if="isDate">
        <span class="base-grid-toolbar__group-label">{{ tGrid('base.grid.group.dateUnitAria') }}</span>
        <CustomSelect
          :model-value="group.dateUnit ?? 'day'"
          :options="unitOptions"
          use-portal-to-body
          data-group-unit="true"
          @update:model-value="selectUnit"
        />
      </template>
      <span class="base-grid-toolbar__group-label">{{ tGrid('base.grid.group.order') }}</span>
      <CustomSelect
        :model-value="group.order ?? 'asc'"
        :options="orderOptions"
        use-portal-to-body
        data-group-order="true"
        @update:model-value="selectOrder"
      />
    </div>
    <template #footer>
      <div class="base-grid-toolbar__group-fold">
        <BaseButton size="sm" variant="plain" data-group-collapse-all="true" @click="emit('collapseAll')">
          {{ tGrid('base.grid.group.collapseAll') }}
        </BaseButton>
        <BaseButton size="sm" variant="plain" data-group-expand-all="true" @click="emit('expandAll')">
          {{ tGrid('base.grid.group.expandAll') }}
        </BaseButton>
      </div>
      <BaseButton size="sm" variant="plain" tone="danger" data-group-clear="true" @click="clearGroup">
        {{ tGrid('base.grid.group.clear') }}
      </BaseButton>
    </template>
  </BaseToolbarPanel>
</template>
