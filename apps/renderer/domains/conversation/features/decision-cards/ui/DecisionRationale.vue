<template>
  <dl class="decision-rationale">
    <template v-if="proposal.approach">
      <dt class="decision-card__label">{{ conversationMessage('conversation.decision.approach') }}</dt>
      <dd class="decision-card__prose">{{ proposal.approach }}</dd>
    </template>
    <dt class="decision-card__label">{{ conversationMessage('conversation.decision.reason') }}</dt>
    <dd class="decision-card__prose">{{ proposal.reason }}</dd>
  </dl>
</template>

<script setup lang="ts">
import type { DecisionProposal } from '@app/schemas/conversation-decisions';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

defineProps<{ proposal: DecisionProposal }>();
const { conversationMessage } = useConversationLocalization();
</script>
