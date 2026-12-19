<!-- 各状态的任务数。没设任务表和没读到要说清楚，不能显示成 0。 -->
<template>
  <p v-if="tasks.state !== 'ready'" class="workbench-counts__none" data-testid="workbench-task-state">
    {{ tasks.state === 'no_table' ? workbenchMessage('workbench.tasks.none') : unavailableText }}
  </p>
  <dl v-else class="workbench-counts" data-testid="workbench-task-counts">
    <div v-for="item in items" :key="item.key" class="workbench-counts__item" :class="{ 'is-zero': item.count === 0 }">
      <dt>{{ workbenchMessage(`workbench.tasks.${item.key}`) }}</dt>
      <dd>{{ item.count }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { WorkbenchTaskCounts, WorkbenchTasks } from '@app/schemas/workbench';
import { useTasksUnavailableText } from './useTasksUnavailableText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ readonly tasks: WorkbenchTasks }>();
const { workbenchMessage } = useWorkbenchLocalization();
const unavailableText = useTasksUnavailableText();

const ORDER: readonly (keyof WorkbenchTaskCounts)[] = ['triage', 'todo', 'doing', 'review', 'done'];

/** “未归类”只在真有时出现：它说明表没填全，平时多一格 0 只是干扰。 */
const items = computed(() => {
  if (props.tasks.state !== 'ready') return [];
  const { counts } = props.tasks;
  const keys = counts.uncategorized > 0 ? [...ORDER, 'uncategorized' as const] : ORDER;
  return keys.map(key => ({ key, count: counts[key] }));
});
</script>
