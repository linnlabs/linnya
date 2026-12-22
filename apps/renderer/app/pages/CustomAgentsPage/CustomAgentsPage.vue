<!--
  apps/renderer/app/pages/CustomAgentsPage/CustomAgentsPage.vue

  Agent 管理页面：装配 custom-agents 领域的整页视图。
-->
<template>
  <CustomAgentsView :entry="scene" />
</template>

<script setup lang="ts">
import { CustomAgentsView } from '@/domains/custom-agents';

defineProps<{
  scene: { readonly projectId: string | null; readonly agentId?: string | null; readonly visit: number };
}>();
</script>
