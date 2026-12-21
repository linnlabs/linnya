import { computed, ref } from 'vue';
import { hasStaleDecisionMaterials, type DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { useDecisionCardStore, type DecisionDraft } from '../store/decisionCardStore';

/** 一张卡的选择、补充说明与提交。草稿按卡片编号存，默认落在推荐项上。 */
export function useDecisionAnswer(input: {
  readonly card: () => DecisionCard;
  readonly port: () => DecisionCardPort;
  readonly onUpdated: (card: DecisionCard) => void;
}) {
  const store = useDecisionCardStore();
  const submitting = ref(false);
  const noticeKey = ref<ConversationMessageKey | null>(null);
  const draft = computed<DecisionDraft>(() => {
    const { id, proposal } = input.card();
    const recommended = proposal.recommended_option_id;
    return store.drafts.get(id) ?? { choice: recommended === null ? null : { optionId: recommended }, note: '' };
  });
  /** 几个方案都不合适时，不说明想要什么，提卡的一方无从继续。 */
  const canSubmit = computed(() => {
    const { choice, note } = draft.value;
    return !submitting.value && choice !== null && (choice.optionId !== null || note.trim() !== '');
  });

  async function submit(): Promise<void> {
    const card = input.card();
    const { choice, note } = draft.value;
    if (choice === null || !canSubmit.value) return;
    submitting.value = true;
    noticeKey.value = null;
    try {
      // 只有界面已经标出变化时，才确认用户刚看到的版本。
      const revision = hasStaleDecisionMaterials(card.material_states) ? card.materials_revision : null;
      const { outcome, card: updated } = await input.port().answer(card.id, {
        option_id: choice.optionId,
        note: note.trim() || null,
        materials_revision: revision,
      });
      input.onUpdated(updated);
      if (updated.status !== 'open') store.clearDraft(card.id);
      // 再次改动时卡顶的提示没有变化，在提交处说明这次选择未生效。
      if (outcome === 'materials_changed' && revision !== null) noticeKey.value = 'conversation.decision.materialsChangedAgain';
      if (outcome === 'already_answered') noticeKey.value = 'conversation.decision.alreadyAnswered';
      if (outcome === 'not_open') noticeKey.value = 'conversation.decision.notOpen';
    } catch (error: unknown) {
      console.warn('[DecisionCards] 提交选择失败', { cardId: card.id, error });
      noticeKey.value = 'conversation.decision.submitFailed';
    } finally {
      submitting.value = false;
    }
  }

  return {
    choice: computed({
      get: () => draft.value.choice,
      set: (choice) => store.setDraft(input.card().id, { ...draft.value, choice }),
    }),
    note: computed({
      get: () => draft.value.note,
      set: (note) => store.setDraft(input.card().id, { ...draft.value, note }),
    }),
    submitting,
    canSubmit,
    noticeKey,
    submit,
  };
}
