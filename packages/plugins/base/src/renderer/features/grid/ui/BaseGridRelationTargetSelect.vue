<script setup lang="ts">
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import { computed } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridRelationTargetTable } from '../definitions/gridTypes';
import { RELATION_ANY_TARGET } from '../functions/relationTarget';

/**
 * 关系列的目标选择器：本项目的表，最后一项是“不限目标”。新建列和编辑列改成关联共用这一个，
 * 两处的选项与取值一致；取值用 relationTargetRequest 换成列请求。空串表示还没选。
 */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    tables: readonly BaseGridRelationTargetTable[];
    disabled?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    disabled: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const options = computed<readonly CustomSelectOption<string>[]>(() => [
  ...props.tables.map(table => ({ value: table.id, text: table.name })),
  {
    value: RELATION_ANY_TARGET,
    text: formatGridMessage(props.translate, 'base.grid.column.relationAnyTarget'),
  },
]);
</script>

<template>
  <CustomSelect
    :model-value="modelValue"
    :options="options"
    :placeholder="formatGridMessage(translate, 'base.grid.column.relationTargetPlaceholder')"
    :disabled="disabled"
    use-portal-to-body
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>
