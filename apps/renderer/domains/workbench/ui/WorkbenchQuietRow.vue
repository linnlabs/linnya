<!-- 没有动静的项目：一行说清名字、任务数和最近更新；展开后看完整进展。 -->
<template>
  <div class="workbench-quiet">
    <button
      type="button"
      class="workbench-row workbench-quiet__row"
      :aria-expanded="expanded"
      data-testid="workbench-quiet-project"
      :data-project-id="project.project_id"
      @click="emit('toggle')"
    >
      <ChevronIcon class="workbench-quiet__chevron" :class="{ 'is-open': expanded }" direction="right" />
      <span class="workbench-quiet__name">{{ project.name }}</span>
      <span class="workbench-quiet__tasks">{{ taskText }}</span>
      <span class="workbench-row__time">{{ workbenchMessage('workbench.quiet.lastActive', { time: historyTime(project.last_active_at) }) }}</span>
    </button>
    <slot v-if="expanded" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchProject } from '@app/schemas/workbench';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useTasksUnavailableText } from './useTasksUnavailableText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{ readonly project: WorkbenchProject; readonly expanded: boolean }>();
const emit = defineEmits<{ toggle: [] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const unavailableText = useTasksUnavailableText();

/** 一行放不下全部状态：只说还没做完的，读不到时照实说。 */
const taskText = computed(() => {
  const { tasks } = props.project;
  if (tasks.state === 'unavailable') return unavailableText.value;
  if (tasks.state === 'no_table') return '';
  return (['doing', 'todo'] as const)
    .filter(key => tasks.counts[key] > 0)
    .map(key => `${workbenchMessage(`workbench.tasks.${key}`)} ${tasks.counts[key]}`)
    .join('  ');
});
</script>
