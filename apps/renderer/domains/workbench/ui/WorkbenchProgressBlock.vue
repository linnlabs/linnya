<!-- 项目进展：选定文档开头的一段、任务数和最近产出。 -->
<template>
  <section class="workbench-block workbench-block--progress">
    <div v-if="project.progress" class="workbench-progress">
      <div class="workbench-progress__excerpt">
        <p v-if="project.progress.excerpt_markdown === null" class="workbench-block__none">{{ workbenchMessage('workbench.progress.unread') }}</p>
        <slot v-else-if="project.progress.excerpt_markdown.trim()" name="excerpt" :markdown="project.progress.excerpt_markdown" />
        <p v-else class="workbench-block__none">{{ workbenchMessage('workbench.progress.empty') }}</p>
      </div>
      <p class="workbench-progress__source">
        <button type="button" class="workbench-link" data-testid="workbench-progress-document" @click="emit('open-document', project.progress.document_node_id, project.progress.title)">
          {{ project.progress.title }}
        </button>
        <span>{{ workbenchMessage('workbench.progress.updated', { time: historyTime(project.progress.updated_at) }) }}</span>
        <span v-if="project.progress.pending_revision_count === null">
          {{ workbenchMessage('workbench.progress.pendingUnread') }}
        </span>
        <span v-else-if="project.progress.pending_revision_count > 0">
          {{ workbenchMessage('workbench.progress.pending', { count: project.progress.pending_revision_count }) }}
        </span>
      </p>
    </div>

    <WorkbenchTaskCounts :tasks="project.tasks" />

    <div v-if="project.outputs.length > 0" class="workbench-outputs">
      <span class="workbench-outputs__label">{{ workbenchMessage('workbench.outputs.title') }}</span>
      <span v-for="output in project.outputs" :key="output.document_node_id" class="workbench-outputs__item">
        <button type="button" class="workbench-link" data-testid="workbench-output" @click="emit('open-document', output.document_node_id, output.title)">
          <MiddleTruncateText :text="output.title" />
        </button>
        <span class="workbench-outputs__time">{{ historyTime(output.at) }}</span>
      </span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useHistoryTime } from '@app/localization';
import type { WorkbenchProject } from '@app/schemas/workbench';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import WorkbenchTaskCounts from './WorkbenchTaskCounts.vue';

defineProps<{ readonly project: WorkbenchProject }>();
const emit = defineEmits<{ 'open-document': [documentId: string, title: string] }>();
defineSlots<{ excerpt?: (props: { markdown: string }) => unknown }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
</script>
