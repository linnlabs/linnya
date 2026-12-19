<template>
  <div class="decision-options" role="radiogroup" :aria-label="conversationMessage('conversation.decision.options')">
    <CustomRadio
      v-for="option in proposal.options"
      :key="option.id"
      :model-value="selected ?? ''"
      :value="option.id"
      :name="groupName"
      :disabled="disabled"
      :class-names="{ root: `decision-option${option.id === selected ? ' is-selected' : ''}`, indicator: 'decision-option__radio' }"
      @update:model-value="$emit('select', $event)"
    >
      <span class="decision-option__text">
        <span class="decision-option__name">
          {{ option.label }}
          <span v-if="option.id === proposal.recommended_option_id" class="decision-option__recommended">
            {{ conversationMessage('conversation.decision.recommended') }}
          </span>
        </span>
        <span v-if="option.detail" class="decision-option__detail">{{ option.detail }}</span>
      </span>
    </CustomRadio>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import type { DecisionProposal } from '@app/schemas/conversation-decisions';
import { CustomRadio } from '@linnya/renderer-ui';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

defineProps<{ proposal: DecisionProposal; selected: string | null; disabled: boolean }>();
defineEmits<{ select: [optionId: string] }>();
const { conversationMessage } = useConversationLocalization();
const groupName = useId();
</script>
