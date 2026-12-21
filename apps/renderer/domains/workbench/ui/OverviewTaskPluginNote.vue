<!-- 缺任务插件时说明少了什么、需要哪个插件。项目里没有任务文件时不出现。 -->
<template>
  <p v-if="tasks" class="workbench-quiet-line" role="status" data-testid="workbench-tasks-off">
    {{ workbenchMessage(message, { required: requiredPluginText(tasks, workbenchMessage) }) }}
    <button type="button" class="workbench-quiet-link" @click="emit('open', { kind: 'plugins' })">
      {{ workbenchMessage('workbench.openPlugins') }}<ChevronIcon direction="right" />
    </button>
  </p>
</template>

<script setup lang="ts">
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { requiredPluginText, type InactiveTasks } from '../functions/taskAvailability';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{
  readonly tasks: InactiveTasks | null;
  readonly message: 'workbench.needs.tasksOff' | 'workbench.handled.tasksOff';
}>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
const { workbenchMessage } = useWorkbenchLocalization();
</script>
