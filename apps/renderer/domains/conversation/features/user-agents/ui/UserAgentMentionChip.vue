<template><span
  v-if="liveAgent"
  class="user-agent-mention-chip"
  :data-agent-mention-id="agentId"
  :data-linnya-tooltip="liveAgent.description || undefined"
  data-testid="user-agent-mention-chip"
><span class="user-agent-mention-chip__avatar" aria-hidden="true"><EntityAvatar :icon="liveAgent.icon" :color="liveAgent.color" :size="16" /></span><span class="user-agent-mention-chip__name">@{{ liveAgent.name }}</span></span><template v-else>@{{ name }}</template></template>

<script setup lang="ts">
import { computed } from 'vue';
import { EntityAvatar } from '@/domains/icon-library';
import { findUserAgentDirectoryPort } from '../registry/userAgentDirectoryPort';
import '../styles/UserAgentMentionChip.css';

const props = defineProps<{
  readonly agentId: string;
  readonly name: string;
}>();

const directory = findUserAgentDirectoryPort();
const liveAgent = computed(() =>
  directory.agents.value.find(agent => agent.agentId === props.agentId) ?? null,
);
</script>
