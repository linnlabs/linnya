import { computed, ref } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { hasStaleDecisionMaterials } from '../functions/presentDecisionCard';
import { useDecisionCardStore } from '../store/decisionCardStore';

/** 一张卡的选择、补充说明与提交。草稿按卡片编号存，默认落在推荐项上。 */
export function useDecisionAnswer(input: {
  readonly card: () => DecisionCard;
  readonly port: () => DecisionCardPort;
  readonly onUpdated: (card: DecisionCard) => void;
}) {
  const store = useDecisionCardStore();
  const submitting = ref(false);
  const noticeKey = ref<ConversationMessageKey | null>(null);
  const draft = computed(() => store.drafts.get(input.card().id)
    ?? { optionId: input.card().proposal.recommended_option_id, note: '' });

  async function submit(): Promise<void> {
    const card = input.card();
    const { optionId, note } = draft.value;
    if (optionId === null || submitting.value) return;
    submitting.value = true;
    noticeKey.value = null;
    try {
      const { outcome, card: updated } = await input.port().answer(card.id, {
        option_id: optionId,
        note: note.trim() || null,
        // 只有界面已经把变化标出来、按钮也写着“仍然选定”时才算用户看过。
        accept_changed_materials: hasStaleDecisionMaterials(card.material_states),
      });
      input.onUpdated(updated);
      if (updated.status !== 'open') store.clearDraft(card.id);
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
    optionId: computed({
      get: () => draft.value.optionId,
      set: (optionId) => store.setDraft(input.card().id, { ...draft.value, optionId }),
    }),
    note: computed({
      get: () => draft.value.note,
      set: (note) => store.setDraft(input.card().id, { ...draft.value, note }),
    }),
    submitting,
    noticeKey,
    submit,
  };
}
