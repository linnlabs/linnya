<script setup lang="ts">
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import { computed } from 'vue';
import type { ColumnTypeChoiceGroup } from '../functions/gridColumnMenu';
import type { GridColumnKind, TaskColumnChoice } from '../functions/taskColumns';
import BaseGridColumnTypeIcon from './BaseGridColumnTypeIcon.vue';
import { COLUMN_TYPE_ICONS, TASK_COLUMN_ICONS } from './columnTypeIcons';

/**
 * 列类型选择框：新建列和改类型共用，分组标题、类型图标与搜索都走标准下拉菜单。
 * 九种任务列平铺在末尾的“任务”一组；本表已有的或此处不能选的置灰并写明原因。
 */
const props = withDefaults(
  defineProps<{
    modelValue: GridColumnKind;
    groups: readonly ColumnTypeChoiceGroup[];
    /** 触发器的可访问名称，下拉菜单也用它作标题。 */
    label: string;
    searchPlaceholder: string;
    disabled?: boolean;
    taskChoices?: readonly TaskColumnChoice[];
    taskGroupLabel?: string;
  }>(),
  { disabled: false, taskChoices: () => [], taskGroupLabel: '' }
);

const emit = defineEmits<{
  'update:modelValue': [kind: GridColumnKind];
}>();

const options = computed<readonly CustomSelectOption<GridColumnKind>[]>(() => [
  ...props.groups.flatMap((group): CustomSelectOption<GridColumnKind>[] => [
    { isGroup: true, label: group.label },
    ...group.types.map(choice => ({
      value: choice.value,
      text: choice.text,
      keywords: choice.keywords,
      iconComponent: COLUMN_TYPE_ICONS[choice.value],
    })),
  ]),
  ...(props.taskChoices.length > 0
    ? [
        { isGroup: true as const, label: props.taskGroupLabel },
        ...props.taskChoices.map(
          (choice): CustomSelectOption<GridColumnKind> => ({
            value: choice.value,
            text: choice.text,
            keywords: choice.keywords,
            iconComponent: TASK_COLUMN_ICONS[choice.value],
            // 当前选中的那一项（改类型时它就是这一列自己）不置灰。
            ...(choice.disabledReason && choice.value !== props.modelValue
              ? { disabled: true, disabledReason: choice.disabledReason }
              : { description: choice.description }),
          })
        ),
      ]
    : []),
]);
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
