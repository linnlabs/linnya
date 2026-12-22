<template>
  <span class="turn-work-fold-agents">
    <span
      v-for="item in items"
      :key="item.key"
      class="turn-work-fold-agents__item"
    >
      <EntityAvatar :icon="item.entry.icon" :color="item.entry.color" :size="16" />
      <span class="turn-work-fold-agents__name">{{ item.entry.name }}</span>
    </span>
    <span
      v-if="summary.totalCount > summary.visible.length"
      class="turn-work-fold-agents__more"
    >{{ moreLabel }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { EntityAvatar } from '@/domains/icon-library';
import { findUserAgent, findUserAgentDirectoryPort } from '../../user-agents';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import type { TurnWorkFoldAgentsSummary } from '../functions/projectTurnWorkFoldAgents';

const props = defineProps<{
  readonly summary: TurnWorkFoldAgentsSummary;
}>();

const directory = findUserAgentDirectoryPort();
const { conversationMessage } = useConversationLocalization();

const items = computed(() => props.summary.visible.map((agent, index) => ({
  key: agent.agentId ?? `${agent.name}:${index}`,
  entry: findUserAgent(directory.agents.value, {
    agentId: agent.agentId,
    name: agent.name,
  }),
})));
const moreLabel = computed(() => conversationMessage('conversation.turn.workFoldMoreAgents', {
  count: props.summary.totalCount,
}));
</script>
