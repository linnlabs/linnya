import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';

/** 还没提交的选择。虚拟列表会卸载离开视口的卡片，草稿留在这里才不会丢。 */
export interface DecisionDraft {
  readonly optionId: string | null;
  readonly note: string;
}

export const useDecisionCardStore = defineStore('conversation-decision-cards', () => {
  const cardsByConversation = shallowRef<ReadonlyMap<string, readonly DecisionCard[]>>(new Map());
  const drafts = shallowRef<ReadonlyMap<string, DecisionDraft>>(new Map());

  function replaceCards(conversationId: string, cards: readonly DecisionCard[]): void {
    cardsByConversation.value = new Map(cardsByConversation.value).set(conversationId, cards);
  }

  /** 转交后的卡同时出现在两段对话里，一次更新所有位置。 */
  function applyCard(card: DecisionCard): void {
    cardsByConversation.value = new Map([...cardsByConversation.value].map(([conversationId, cards]) => [
      conversationId, cards.map(item => item.id === card.id ? card : item),
    ]));
  }

  function setDraft(cardId: string, draft: DecisionDraft): void {
    drafts.value = new Map(drafts.value).set(cardId, draft);
  }

  function clearDraft(cardId: string): void {
    const next = new Map(drafts.value);
    next.delete(cardId);
    drafts.value = next;
  }

  return { cardsByConversation, drafts, replaceCards, applyCard, setDraft, clearDraft };
});
