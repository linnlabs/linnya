import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';

/** 用户的一次选择；`optionId` 为 null 表示几个方案都不合适，与还没选是两回事。 */
export interface DecisionChoice {
  readonly optionId: string | null;
}

/** 还没提交的选择。虚拟列表会卸载离开视口的卡片，草稿留在这里才不会丢。 */
export interface DecisionDraft {
  readonly choice: DecisionChoice | null;
  readonly note: string;
}

/** 一次性定位到指定决策卡的请求；requestId 递增，确保重复点击同一张卡也能再次触发。 */
export interface DecisionCardJumpRequest {
  readonly requestId: number;
  readonly conversationId: string;
  readonly decisionCardId: string;
  readonly initialActiveElement: Element | null;
}

export const useDecisionCardStore = defineStore('conversation-decision-cards', () => {
  const cardsByConversation = shallowRef<ReadonlyMap<string, readonly DecisionCard[]>>(new Map());
  const drafts = shallowRef<ReadonlyMap<string, DecisionDraft>>(new Map());
  const pendingJump = shallowRef<DecisionCardJumpRequest | null>(null);
  let nextJumpRequestId = 0;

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

  function requestJump(conversationId: string, decisionCardId: string, initialActiveElement: Element | null): void {
    pendingJump.value = { requestId: ++nextJumpRequestId, conversationId, decisionCardId, initialActiveElement };
  }

  function consumeJump(requestId: number): void {
    if (pendingJump.value?.requestId === requestId) pendingJump.value = null;
  }

  function clearJump(): void {
    pendingJump.value = null;
  }

  return {
    cardsByConversation, drafts, pendingJump,
    replaceCards, applyCard, setDraft, clearDraft, requestJump, consumeJump, clearJump,
  };
});
