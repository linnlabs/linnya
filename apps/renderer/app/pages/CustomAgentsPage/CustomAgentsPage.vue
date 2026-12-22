<!--
  apps/renderer/app/pages/CustomAgentsPage/CustomAgentsPage.vue

  Agent 管理页面：装配 custom-agents 领域的整页视图。
-->
<template>
  <CustomAgentsView :entry="scene" @request-draw-icon="drawIcon" />
</template>

<script setup lang="ts">
import { openDraftConversationWithText } from '@/app/workflows/conversation-draft/orchestration/openDraftConversationWithText';
import { CustomAgentsView } from '@/domains/custom-agents';

defineProps<{
  scene: { readonly projectId: string | null; readonly agentId: string | null; readonly visit: number };
}>();

function drawIcon(request: { readonly prompt: string; readonly projectId: string | null }): void {
  void openDraftConversationWithText(
    request.projectId ? { kind: 'project', projectId: request.projectId } : { kind: 'linnya-assistant' },
    request.prompt,
  );
}
</script>
