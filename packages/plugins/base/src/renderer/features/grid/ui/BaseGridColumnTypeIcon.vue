<script setup lang="ts">
import type { BaseColumnTypeId, BaseTaskColumnType } from '@plugin/base/shared';
import { computed } from 'vue';
import { isTaskColumnType, type GridColumnKind } from '../functions/taskColumns';
import { COLUMN_TYPE_ICONS, TASK_COLUMN_ICONS } from './columnTypeIcons';

/** 列类型图标。传任务列种类时用任务图标并带强调色，列头、详情和类型选择器处处一致。 */
const props = defineProps<{
  type: GridColumnKind;
}>();

const task = computed<BaseTaskColumnType | null>(() => (isTaskColumnType(props.type) ? props.type : null));
const plain = computed<BaseColumnTypeId | null>(() => (isTaskColumnType(props.type) ? null : props.type));
</script>

<template>
  <component
    :is="TASK_COLUMN_ICONS[task]"
    v-if="task"
    class="base-grid__task-column-icon"
    :data-column-type-icon="task"
    aria-hidden="true"
  />
  <component v-else-if="plain" :is="COLUMN_TYPE_ICONS[plain]" :data-column-type-icon="plain" aria-hidden="true" />
</template>
