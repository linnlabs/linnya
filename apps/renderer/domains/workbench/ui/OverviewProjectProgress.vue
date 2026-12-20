<template>
  <p v-if="progress.state === 'unavailable'" class="workbench-progress-unavailable" data-testid="workbench-task-state">
    {{ unavailableText }}
  </p>
  <div v-else class="workbench-progress-meter" data-testid="workbench-project-progress">
    <div class="workbench-progress-meter__track" aria-hidden="true">
      <div
        class="workbench-progress-meter__fill"
        :style="{ '--workbench-progress-width': `${Math.round(progress.ratio * 100)}%` }"
      />
    </div>
    <span class="workbench-progress-meter__caption">
      <span class="workbench-progress-meter__ratio">
        {{ workbenchMessage('workbench.project.progressRatio', { done: progress.done, total: progress.total }) }}
      </span>
      <template v-if="progress.overdueCount > 0">
        <span class="workbench-progress-meter__sep" aria-hidden="true">·</span>
        <span class="workbench-progress-meter__overdue">
          {{ workbenchMessage('workbench.project.overdue', { count: progress.overdueCount }) }}
        </span>
      </template>
      <template v-if="progress.dueSoonCount > 0">
        <span class="workbench-progress-meter__sep" aria-hidden="true">·</span>
        <span class="workbench-progress-meter__due">
          {{ workbenchMessage('workbench.project.dueSoon', { count: progress.dueSoonCount }) }}
        </span>
      </template>
    </span>
  </div>
</template>

<script setup lang="ts">
import type { OverviewProjectProgress } from '../functions/overviewProjection';
import { useTasksUnavailableText } from './useTasksUnavailableText';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{
  readonly progress: OverviewProjectProgress;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const unavailableText = useTasksUnavailableText();
</script>
