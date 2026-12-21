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
      <p v-if="statusText" class="decision-card__status" :class="{ 'needs-you': isOpen && card.responsible === 'user' }">
        {{ statusText }}
      </p>
      <h3 :id="titleId" ref="title" tabindex="-1" class="decision-card__title">{{ proposal.title }}</h3>
    </header>

    <template v-if="isOpen">
      <DecisionBody :card="card" :port="port" />
      <section v-if="card.forward" class="decision-card__lead">
        <h4 class="decision-card__label">{{ conversationMessage('conversation.decision.leadRecommendation') }}</h4>
        <p class="decision-card__prose">{{ card.forward.recommendation }}</p>
      </section>
      <p v-if="stale" class="decision-card__warning" role="status">
        {{ conversationMessage('conversation.decision.materialsStale', { names: staleNames }) }}
      </p>
      <form class="decision-card__answer" @submit.prevent="submit">
        <DecisionOptions
          :proposal="proposal"
          :choice="answer.choice.value"
          :disabled="answer.submitting.value"
          @select="answer.choice.value = $event"
        />
        <CustomTextarea
          v-model="answer.note.value"
          size="compact"
          auto-grow
          :rows="1"
          control-class="decision-card__note-input"
          :maxlength="4000"
          :disabled="answer.submitting.value"
          :placeholder="conversationMessage(noteKey)"
          :aria-label="conversationMessage(noteKey)"
        />
        <div class="decision-card__footer">
          <p class="decision-card__meanwhile">
            {{ proposal.meanwhile
              ? conversationMessage('conversation.decision.meanwhile', { text: proposal.meanwhile })
              : conversationMessage('conversation.decision.waiting') }}
          </p>
          <BaseButton type="submit" variant="primary" :disabled="!answer.canSubmit.value">
            {{ submitLabel }}
          </BaseButton>
        </div>
      </form>
    </template>

    <template v-else>
      <div v-if="card.answer" class="decision-card__outcome">
        <p class="decision-card__chosen">
          <CheckmarkIcon class="decision-card__check" />
          <span v-if="card.answer.option_id === null">
            {{ conversationMessage(card.answer.answered_by === 'user'
              ? 'conversation.decision.noneByUser' : 'conversation.decision.noneByLead') }}
          </span>
          <span v-else>
            {{ conversationMessage(card.answer.answered_by === 'user'
              ? 'conversation.decision.chosenByUser' : 'conversation.decision.chosenByLead') }}
            <strong>{{ chosen?.label ?? card.answer.option_id }}</strong>
          </span>
        </p>
        <p v-if="card.answer.note" class="decision-card__note">{{ card.answer.note }}</p>
        <p class="decision-card__delivery" :class="{ 'is-failed': card.answer.delivery === 'failed' }" role="status">
          {{ conversationMessage(resolveDecisionDeliveryKey(card, card.answer, working), { agent: externalAgent }) }}
        </p>
      </div>
      <DecisionDisclosure :label="conversationMessage('conversation.decision.fullCard')">
        <DecisionBody :card="card" :port="port" />
        <section v-if="card.forward" class="decision-card__lead">
          <h4 class="decision-card__label">{{ conversationMessage('conversation.decision.leadRecommendation') }}</h4>
          <p class="decision-card__prose">{{ card.forward.recommendation }}</p>
        </section>
        <DecisionOptions :proposal="proposal" :choice="card.answer ? { optionId: card.answer.option_id } : null" disabled />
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
import { listStaleMaterialNames } from '../functions/findDecisionMaterial';
import {
  resolveDecisionDeliveryKey, resolveDecisionStatusKey, type DecisionCardPlacement,
} from '../functions/presentDecisionCard';
import { useDecisionAnswer } from '../orchestration/useDecisionAnswer';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import DecisionBody from './DecisionBody.vue';
import DecisionDisclosure from './DecisionDisclosure.vue';
import DecisionOptions from './DecisionOptions.vue';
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
// 总览把提出者写在标题上方那一行，对话里没有那一行，外部 Agent 提的卡在这里说明是谁提的。
const statusText = computed(() => {
  const status = resolveDecisionStatusKey(props.card, props.placement);
  return [
    ...(props.card.external_sender && props.placement !== 'workbench'
      ? [conversationMessage('conversation.decision.proposedBy', { agent: externalAgent.value })] : []),
    ...(status ? [conversationMessage(status)] : []),
  ].join(' · ');
});
const stale = computed(() => hasStaleDecisionMaterials(props.card.material_states));
const staleNames = computed(() => listStaleMaterialNames(props.card)
  .map(name => `“${name}”`).join(conversationMessage('conversation.decision.nameSeparator')));
const externalAgent = computed(() => props.card.external_sender?.name ?? conversationMessage('conversation.decision.externalAgent'));
const answer = useDecisionAnswer({
  card: () => props.card, port: () => props.port, onUpdated: card => emit('updated', card),
});
const optionOf = (id: string | null | undefined) => proposal.value.options.find(option => option.id === id);
const chosen = computed(() => optionOf(props.card.answer?.option_id));
const noneFits = computed(() => answer.choice.value?.optionId === null);
const noteKey = computed(() => noneFits.value ? 'conversation.decision.opinion' : 'conversation.decision.note');
const submitLabel = computed(() => {
  if (answer.submitting.value) return conversationMessage('conversation.decision.submitting');
  if (noneFits.value) return conversationMessage('conversation.decision.submitOpinion');
  const option = optionOf(answer.choice.value?.optionId)?.label;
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
</script>
