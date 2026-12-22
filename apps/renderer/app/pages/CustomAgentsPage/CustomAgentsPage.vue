<!--
  apps/renderer/app/pages/CustomAgentsPage/CustomAgentsPage.vue

  Agent 管理页面：装配 custom-agents 领域的整页视图。
-->
<template>
  <CustomAgentsView :entry="scene" @request-draw-icon="drawIcon" @request-try-chat="tryChat" />
</template>

<script setup lang="ts">
import { openDraftConversationWithAgent } from '@/app/workflows/conversation-draft/orchestration/openDraftConversationWithAgent';
import { openDraftConversationWithText } from '@/app/workflows/conversation-draft/orchestration/openDraftConversationWithText';
import type { WorkspaceNavigationScope } from '@/shared/ports/workspaceNavigationPort';
import { CustomAgentsView } from '@/domains/custom-agents';

defineProps<{
  scene: { readonly projectId: string | null; readonly agentId: string | null; readonly visit: number };
}>();

function entryScope(projectId: string | null): WorkspaceNavigationScope {
  return projectId ? { kind: 'project', projectId } : { kind: 'linnya-assistant' };
}

function drawIcon(request: { readonly prompt: string; readonly projectId: string | null }): void {
  void openDraftConversationWithText(entryScope(request.projectId), request.prompt);
}

function tryChat(request: { readonly agentId: string; readonly projectId: string | null }): void {
  void openDraftConversationWithAgent(entryScope(request.projectId), request.agentId);
}
</script>
