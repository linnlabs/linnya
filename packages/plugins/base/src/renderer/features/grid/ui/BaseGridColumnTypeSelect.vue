<script setup lang="ts">
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import type { BaseColumnTypeId } from '@plugin/base/shared';
import { computed } from 'vue';
import type { ColumnTypeChoiceGroup } from '../functions/gridColumnMenu';
import BaseGridColumnTypeIcon from './BaseGridColumnTypeIcon.vue';
import { COLUMN_TYPE_ICONS } from './columnTypeIcons';

/** 列类型选择框：新建列和改类型共用，分组标题、类型图标与搜索都走标准下拉菜单。 */
const props = withDefaults(
  defineProps<{
    modelValue: BaseColumnTypeId;
    groups: readonly ColumnTypeChoiceGroup[];
    /** 触发器的可访问名称，下拉菜单也用它作标题。 */
    label: string;
    searchPlaceholder: string;
    disabled?: boolean;
  }>(),
  { disabled: false }
);

const emit = defineEmits<{
  'update:modelValue': [type: BaseColumnTypeId];
}>();

const options = computed<readonly CustomSelectOption<BaseColumnTypeId>[]>(() =>
  props.groups.flatMap((group): CustomSelectOption<BaseColumnTypeId>[] => [
    { isGroup: true, label: group.label },
    ...group.types.map(choice => ({
      value: choice.value,
      text: choice.text,
      keywords: choice.keywords,
      iconComponent: COLUMN_TYPE_ICONS[choice.value],
    })),
  ])
);
</script>

<template>
  <CustomSelect
    :model-value="modelValue"
    :options="options"
    :disabled="disabled"
    :trigger-aria-label="label"
    searchable
    :search-placeholder="searchPlaceholder"
    use-portal-to-body
    options-max-height="min(460px, calc(100vh - 32px))"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <!-- 触发器和列头一样带类型图标，选中哪种一眼可见。 -->
    <template #selected-value="{ displayValue }">
      <span class="base-grid__column-type-value">
        <BaseGridColumnTypeIcon :type="modelValue" class="base-grid__column-type-value-icon" />
        <span class="base-grid__column-type-value-label">{{ displayValue }}</span>
      </span>
    </template>
  </CustomSelect>
</template>
