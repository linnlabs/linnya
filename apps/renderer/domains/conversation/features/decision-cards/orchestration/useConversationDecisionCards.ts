import { computed, onBeforeUnmount, watch, type ComputedRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { findDecisionCardPort } from '../registry/decisionCardPort';
import { useDecisionCardStore } from '../store/decisionCardStore';

const NO_CARDS: readonly DecisionCard[] = [];

/** 一段对话里要显示的卡；打开对话时读一次，之后按变化信号重读。 */
export function useConversationDecisionCards(conversationId: () => string): ComputedRef<readonly DecisionCard[]> {
  const port = findDecisionCardPort();
  const store = useDecisionCardStore();
  let generation = 0;

  function refresh(): void {
    const id = conversationId();
    const current = ++generation;
    if (!port || !id) return;
    void port.list(id)
      .then((cards) => {
        if (current === generation) store.replaceCards(id, cards);
      })
      .catch((error: unknown) => {
        console.warn('[DecisionCards] 读取对话的决策卡失败', { conversationId: id, error });
      });
  }

  const stopWatching = port?.watch(refresh);
  watch(conversationId, refresh, { immediate: true });
  onBeforeUnmount(() => {
    generation += 1;
    stopWatching?.();
  });

  return computed(() => store.cardsByConversation.get(conversationId()) ?? NO_CARDS);
}
