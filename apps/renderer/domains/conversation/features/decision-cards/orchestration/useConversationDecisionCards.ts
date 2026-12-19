import { computed, onBeforeUnmount, watch, type ComputedRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { findDecisionCardPort } from '../registry/decisionCardPort';
import { useDecisionCardStore } from '../store/decisionCardStore';

const NO_CARDS: readonly DecisionCard[] = [];

/** 一段对话里要显示的卡；打开对话时读一次，之后按变化信号重读，定位前可强制重读并等待最新结果。 */
export function useConversationDecisionCards(conversationId: () => string): {
  readonly cards: ComputedRef<readonly DecisionCard[]>;
  readonly refreshForJump: () => Promise<readonly DecisionCard[]>;
} {
  const port = findDecisionCardPort();
  const store = useDecisionCardStore();
  let generation = 0;
  let inFlight: Promise<void> | null = null;

  function refresh(): Promise<void> {
    const id = conversationId();
    const current = ++generation;
    if (!port || !id) {
      inFlight = null;
      return Promise.resolve();
    }
    const request = port.list(id)
      .then((cards) => {
        if (current === generation) store.replaceCards(id, cards);
      })
      .catch((error: unknown) => {
        console.warn('[DecisionCards] 读取对话的决策卡失败', { conversationId: id, error });
      })
      .finally(() => {
        if (inFlight === request) inFlight = null;
      });
    inFlight = request;
    return request;
  }

  async function refreshForJump(): Promise<readonly DecisionCard[]> {
    const id = conversationId();
    if (!port || !id) return NO_CARDS;
    void refresh();
    while (inFlight !== null) await inFlight;
    return store.cardsByConversation.get(conversationId()) ?? NO_CARDS;
  }

  const stopWatching = port?.watch(() => { void refresh(); });
  watch(conversationId, () => { void refresh(); }, { immediate: true });
  onBeforeUnmount(() => {
    generation += 1;
    inFlight = null;
    stopWatching?.();
  });

  return {
    cards: computed(() => store.cardsByConversation.get(conversationId()) ?? NO_CARDS),
    refreshForJump,
  };
}
