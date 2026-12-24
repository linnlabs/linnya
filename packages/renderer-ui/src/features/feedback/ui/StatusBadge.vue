<!-- packages/renderer-ui/src/features/feedback/ui/StatusBadge.vue -->
<template>
  <span class="linnya-ui-status-badge">{{ label }}</span>
</template>

<script setup lang="ts">
/** 名称旁的状态小标签，例如“实验性”。只陈述状态，不可点；筛选和内容标签用 TagChip。 */
defineProps<{
  label: string;
}>();
</script>
