<template>
  <div v-if="port" class="conversation-decision-cards">
    <DecisionCardView
      v-for="card in cards"
      :key="card.id"
      :card="card"
      :placement="resolveDecisionPlacement(card, conversationId)"
      :working="statusOf(card.conversation_id) === 'running'"
      :port="port"
      @updated="store.applyCard"
    />
  </div>
</template>

<script setup lang="ts">
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { useConversationRunStatus } from '../../conversation-activity';
import { resolveDecisionPlacement } from '../functions/presentDecisionCard';
import { findDecisionCardPort } from '../registry/decisionCardPort';
import { useDecisionCardStore } from '../store/decisionCardStore';
import DecisionCardView from './DecisionCard.vue';

defineProps<{ cards: readonly DecisionCard[]; conversationId: string }>();
const port = findDecisionCardPort();
const store = useDecisionCardStore();
const { statusOf } = useConversationRunStatus();
</script>
