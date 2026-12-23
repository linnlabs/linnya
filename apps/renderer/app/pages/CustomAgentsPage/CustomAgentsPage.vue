<!--
  apps/renderer/app/pages/CustomAgentsPage/CustomAgentsPage.vue

  Agent 管理页面：装配 custom-agents 领域的整页视图。
-->
<template>
  <CustomAgentsView
    :entry="scene"
    :count-scheduled-tasks="countScheduledTasks"
    @request-try-chat="tryChat"
  />
</template>

<script setup lang="ts">
import { openDraftConversationWithAgent } from '@/app/workflows/conversation-draft/orchestration/openDraftConversationWithAgent';
import { countScheduledTasksUsingAgent } from '@/app/workflows/user-agent-directory/functions/countScheduledTasksUsingAgent';
import type { WorkspaceNavigationScope } from '@/shared/ports/workspaceNavigationPort';
import { CustomAgentsView } from '@/domains/custom-agents';
import { useScheduledTasksStore } from '@/domains/scheduled-tasks';

defineProps<{
  scene: { readonly projectId: string | null; readonly agentId: string | null; readonly visit: number };
}>();

const scheduledTasksStore = useScheduledTasksStore();

function countScheduledTasks(agentId: string): number {
  return countScheduledTasksUsingAgent(scheduledTasksStore.tasks, agentId);
}

function entryScope(projectId: string | null): WorkspaceNavigationScope {
  return projectId ? { kind: 'project', projectId } : { kind: 'linnya-assistant' };
}

function tryChat(request: { readonly agentId: string; readonly projectId: string | null }): void {
  void openDraftConversationWithAgent(entryScope(request.projectId), request.agentId);
}
</script>
