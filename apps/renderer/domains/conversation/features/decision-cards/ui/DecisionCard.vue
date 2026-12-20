<template>
  <article
    class="decision-card"
    :class="{ 'is-open': isOpen, 'is-frameless': placement === 'workbench' }"
    :aria-labelledby="titleId"
    data-testid="decision-card"
    :data-decision-id="card.id"
    :data-status="card.status"
  >
    <header class="decision-card__header">
      <p v-if="statusKey" class="decision-card__status" :class="{ 'needs-you': isOpen && card.responsible === 'user' }">
        {{ conversationMessage(statusKey) }}
      </p>
      <h3 :id="titleId" ref="title" tabindex="-1" class="decision-card__title">{{ proposal.title }}</h3>
    </header>

    <template v-if="isOpen">
      <p class="decision-card__prose">{{ proposal.change }}</p>
      <section v-if="card.forward" class="decision-card__lead">
        <h4 class="decision-card__label">{{ conversationMessage('conversation.decision.leadRecommendation') }}</h4>
        <p class="decision-card__prose">{{ card.forward.recommendation }}</p>
      </section>
      <p v-if="stale" class="decision-card__warning" role="status">
        {{ conversationMessage('conversation.decision.materialsStale') }}
      </p>
      <DecisionMaterials v-if="proposal.materials.length > 0" v-bind="materialProps" />
      <DecisionDisclosure :label="conversationMessage('conversation.decision.details')">
        <DecisionRationale :proposal="proposal" />
      </DecisionDisclosure>
      <form class="decision-card__answer" @submit.prevent="submit">
        <DecisionOptions
          :proposal="proposal"
          :selected="answer.optionId.value"
          :disabled="answer.submitting.value"
          @select="answer.optionId.value = $event"
        />
        <CustomTextarea
          v-model="answer.note.value"
          size="compact"
          auto-grow
          :rows="1"
          control-class="decision-card__note-input"
          :maxlength="4000"
          :disabled="answer.submitting.value"
          :placeholder="conversationMessage('conversation.decision.note')"
          :aria-label="conversationMessage('conversation.decision.note')"
        />
        <div class="decision-card__footer">
          <p class="decision-card__meanwhile">
            {{ proposal.meanwhile
              ? conversationMessage('conversation.decision.meanwhile', { text: proposal.meanwhile })
              : conversationMessage('conversation.decision.waiting') }}
          </p>
          <BaseButton type="submit" variant="primary" :disabled="answer.optionId.value === null || answer.submitting.value">
            {{ submitLabel }}
          </BaseButton>
        </div>
      </form>
    </template>

    <template v-else>
      <div v-if="card.answer && chosen" class="decision-card__outcome">
        <p class="decision-card__chosen">
          <CheckmarkIcon class="decision-card__check" />
          <span>
            {{ conversationMessage(card.answer.answered_by === 'user'
              ? 'conversation.decision.chosenByUser' : 'conversation.decision.chosenByLead') }}
            <strong>{{ chosen.label }}</strong>
          </span>
        </p>
        <p v-if="card.answer.note" class="decision-card__note">{{ card.answer.note }}</p>
        <p class="decision-card__delivery" :class="{ 'is-failed': card.answer.delivery === 'failed' }" role="status">
          {{ conversationMessage(resolveDecisionDeliveryKey(card.answer, working)) }}
        </p>
      </div>
      <DecisionDisclosure :label="conversationMessage('conversation.decision.fullCard')">
        <p class="decision-card__prose">{{ proposal.change }}</p>
        <section v-if="card.forward" class="decision-card__lead">
          <h4 class="decision-card__label">{{ conversationMessage('conversation.decision.leadRecommendation') }}</h4>
          <p class="decision-card__prose">{{ card.forward.recommendation }}</p>
        </section>
        <DecisionMaterials v-if="proposal.materials.length > 0" v-bind="materialProps" />
        <DecisionRationale :proposal="proposal" />
        <DecisionOptions :proposal="proposal" :selected="card.answer?.option_id ?? null" disabled />
      </DecisionDisclosure>
    </template>

    <p v-if="answer.noticeKey.value" class="decision-card__warning" role="alert">
      {{ conversationMessage(answer.noticeKey.value) }}
    </p>
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef } from 'vue';
import { hasStaleDecisionMaterials, type DecisionCard } from '@app/schemas/conversation-decisions';
import { BaseButton, CustomTextarea } from '@linnya/renderer-ui';
import { CheckmarkIcon } from '@linnya/renderer-ui/icons';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import {
  resolveDecisionDeliveryKey, resolveDecisionStatusKey, type DecisionCardPlacement,
} from '../functions/presentDecisionCard';
import { useDecisionAnswer } from '../orchestration/useDecisionAnswer';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import DecisionDisclosure from './DecisionDisclosure.vue';
import DecisionMaterials from './DecisionMaterials.vue';
import DecisionOptions from './DecisionOptions.vue';
import DecisionRationale from './DecisionRationale.vue';
import '../styles/DecisionCard.css';

const props = defineProps<{
  card: DecisionCard;
  placement: DecisionCardPlacement;
  /** 提出这张卡的对话此刻是否有运行在工作；由使用方从运行状态读取。 */
  working: boolean;
  port: DecisionCardPort;
}>();
const emit = defineEmits<{ updated: [card: DecisionCard] }>();

const { conversationMessage } = useConversationLocalization();
const titleId = useId();
const proposal = computed(() => props.card.proposal);
const isOpen = computed(() => props.card.status === 'open');
const statusKey = computed(() => resolveDecisionStatusKey(props.card, props.placement));
const stale = computed(() => hasStaleDecisionMaterials(props.card.material_states));
const answer = useDecisionAnswer({
  card: () => props.card, port: () => props.port, onUpdated: card => emit('updated', card),
});
const optionOf = (id: string | null | undefined) => proposal.value.options.find(option => option.id === id);
const chosen = computed(() => optionOf(props.card.answer?.option_id));
const submitLabel = computed(() => {
  if (answer.submitting.value) return conversationMessage('conversation.decision.submitting');
  const option = optionOf(answer.optionId.value)?.label;
  if (option === undefined) return conversationMessage('conversation.decision.submitEmpty');
  return conversationMessage(stale.value
    ? 'conversation.decision.submitAnyway' : 'conversation.decision.submit', { option });
});
const title = useTemplateRef<HTMLElement>('title');

/** 提交期间控件停用，成功后按钮也不在了，焦点会掉回页面开头。先移到标题上，没提交成再还给原来的控件。 */
async function submit(event: Event): Promise<void> {
  const { activeElement } = document;
  const origin = activeElement instanceof HTMLElement && event.currentTarget instanceof HTMLElement
    && event.currentTarget.contains(activeElement) ? activeElement : null;
  if (origin) title.value?.focus({ preventScroll: true });
  await answer.submit();
  await nextTick();
  if (origin?.isConnected && document.activeElement === title.value) origin.focus({ preventScroll: true });
}

const materialProps = computed(() => ({
  cardId: props.card.id,
  projectId: props.card.project_id,
  materials: proposal.value.materials,
  revision: props.card.materials_revision,
  states: props.card.material_states,
  port: props.port,
}));
</script>
