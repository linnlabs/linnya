<template>
  <div class="run-custom-agents">
    <div
      v-for="card in cards"
      :key="card.agentId"
      class="run-custom-agent-card"
      data-testid="run-custom-agent-card"
    >
      <EntityAvatar :icon="card.icon" :color="card.color" :size="40" />
      <div class="run-custom-agent-card__text">
        <span class="run-custom-agent-card__name">{{ card.name }}</span>
        <span
          v-if="card.summary"
          class="run-custom-agent-card__summary"
        >{{ card.summary }}</span>
        <span
          v-if="card.detail"
          class="run-custom-agent-card__detail"
        >{{ card.detail }}</span>
      </div>
      <div
        v-if="card.actions.length > 0"
        class="run-custom-agent-card__actions"
      >
        <BaseButton
          v-for="action in card.actions"
          :key="action.id"
          :variant="action.variant"
          size="md"
          @click="$emit('act', card, action.id)"
        >{{ action.label }}</BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { EntityAvatar } from '@/domains/icon-library';
import type { RunCustomAgentCard } from '../definitions/runCustomAgents';
import '../styles/RunCustomAgents.css';

defineProps<{ cards: readonly RunCustomAgentCard[] }>();
defineEmits<{ act: [card: RunCustomAgentCard, actionId: string] }>();
</script>
