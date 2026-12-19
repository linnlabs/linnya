<!-- 正在发生：一段对话一行，它的同步子任务缩进在下面。 -->
<template>
  <section class="workbench-block workbench-block--running">
    <h3 class="workbench-block__title">{{ workbenchMessage('workbench.running.title') }}</h3>
    <p v-if="groups.length === 0" class="workbench-block__none">{{ workbenchMessage(areRunsUncertain(unavailable, stale) ? 'workbench.running.unread' : 'workbench.running.none') }}</p>
    <ul v-else class="workbench-list">
      <li v-for="group in list.visible.value" :key="group.run.run_id">
        <WorkbenchRunRow :run="group.run" @open="emit('open-conversation', group.run.conversation_id)" />
        <WorkbenchRunRow
          v-for="run in group.children"
          :key="run.run_id"
          child
          :run="run"
          :parent-agent-name="agentName(group.run.agent_id)"
          @open="emit('open-conversation', run.conversation_id)"
        />
      </li>
    </ul>
    <WorkbenchListMore :list="list" />
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { WorkbenchRun } from '@app/schemas/workbench';
import { groupRunsByParent, areRunsUncertain } from '../functions/workbenchProjects';
import { useCappedList } from './useCappedList';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';
import { useWorkbenchStale } from './useWorkbenchStale';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';
import WorkbenchListMore from './WorkbenchListMore.vue';
import WorkbenchRunRow from './WorkbenchRunRow.vue';

const props = defineProps<{ readonly projectId: string; readonly runs: readonly WorkbenchRun[] }>();
const emit = defineEmits<{ 'open-conversation': [conversationId: string] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const unavailable = useWorkbenchUnavailable();
const stale = useWorkbenchStale();
const { agentName } = useWorkbenchPresentation();
const groups = computed(() => groupRunsByParent(props.runs));
const list = useCappedList(() => `running:${props.projectId}`, () => groups.value);
</script>
