<template>
  <div class="decision-options" role="radiogroup" :aria-label="conversationMessage('conversation.decision.options')">
    <CustomRadio
      v-for="option in proposal.options"
      :key="option.id"
      :model-value="selectedValue"
      :value="option.id"
      :name="groupName"
      :disabled="disabled"
      :class-names="{ root: `decision-option${option.id === selectedValue ? ' is-selected' : ''}`, indicator: 'decision-option__radio' }"
      @update:model-value="$emit('select', { optionId: option.id })"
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
    <CustomRadio
      v-if="!disabled || choice?.optionId === null"
      :model-value="selectedValue"
      :value="NONE_FITS"
      :name="groupName"
      :disabled="disabled"
      :class-names="{ root: `decision-option${selectedValue === NONE_FITS ? ' is-selected' : ''}`, indicator: 'decision-option__radio' }"
      @update:model-value="$emit('select', { optionId: null })"
    >
      <span class="decision-option__text">{{ conversationMessage('conversation.decision.noneFits') }}</span>
    </CustomRadio>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import type { DecisionProposal } from '@app/schemas/conversation-decisions';
import { CustomRadio } from '@linnya/renderer-ui';
import type { DecisionChoice } from '../store/decisionCardStore';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

const props = defineProps<{ proposal: DecisionProposal; choice: DecisionChoice | null; disabled: boolean }>();
defineEmits<{ select: [choice: DecisionChoice] }>();
/** 方案编号不会是空串，用空串代表“都不合适”；false 表示还没选。 */
const NONE_FITS = '';
const selectedValue = computed<string | boolean>(() => props.choice !== null && (props.choice.optionId ?? NONE_FITS));
const { conversationMessage } = useConversationLocalization();
const groupName = useId();
</script>
