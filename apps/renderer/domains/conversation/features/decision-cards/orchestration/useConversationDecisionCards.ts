import { computed, onBeforeUnmount, watch, type ComputedRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { findDecisionCardPort } from '../registry/decisionCardPort';
import { useDecisionCardStore } from '../store/decisionCardStore';

const NO_CARDS: readonly DecisionCard[] = [];

function createAbortError(): Error {
  const error = new Error('decision card fetch wait cancelled');
  error.name = 'AbortError';
  return error;
}

function waitWithAbort(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<void>((resolve, reject) => {
    const handleAbort = (): void => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    void promise.then(
      () => {
        signal.removeEventListener('abort', handleAbort);
        resolve();
      },
      (error: unknown) => {
        signal.removeEventListener('abort', handleAbort);
        reject(error);
      },
    );
  });
}

export interface ConversationDecisionCardsController {
  readonly cards: ComputedRef<readonly DecisionCard[]>;
  /**
   * 定位到指定卡片前等待当前对话的卡片列表落地：
   * - 有在途读取（含打开对话时的首轮请求）则等待最新一代完成；
   * - 没有在途读取且目标卡不在当前列表中（例如对话已打开、通知先于刷新到达）时触发一次重读。
   */
  ensureCardsForJump(decisionCardId: string, signal?: AbortSignal): Promise<readonly DecisionCard[]>;
}

/** 一段对话里要显示的卡；打开对话时读一次，之后按变化信号重读。 */
export function useConversationDecisionCards(
  conversationId: () => string,
): ConversationDecisionCardsController {
  const port = findDecisionCardPort();
  const store = useDecisionCardStore();
  let generation = 0;
  let inFlight: Promise<void> | null = null;
  let settledConversationId: string | null = null;

  function refresh(): Promise<void> {
    const id = conversationId();
    const current = ++generation;
    if (!port || !id) {
      settledConversationId = id || null;
      inFlight = null;
      return Promise.resolve();
    }
    const request = port.list(id)
      .then((cards) => {
        if (current === generation) {
          store.replaceCards(id, cards);
          settledConversationId = id;
        }
      })
      .catch((error: unknown) => {
        if (current === generation) {
          settledConversationId = id;
        }
        console.warn('[DecisionCards] 读取对话的决策卡失败', { conversationId: id, error });
      })
      .finally(() => {
        if (inFlight === request) inFlight = null;
      });
    inFlight = request;
    return request;
  }

  async function waitForInFlight(signal?: AbortSignal): Promise<boolean> {
    let waited = false;
    while (inFlight !== null) {
      waited = true;
      await waitWithAbort(inFlight, signal);
      if (signal?.aborted) throw createAbortError();
    }
    return waited;
  }

  async function ensureCardsForJump(
    decisionCardId: string,
    signal?: AbortSignal,
  ): Promise<readonly DecisionCard[]> {
    if (signal?.aborted) throw createAbortError();
    const id = conversationId();
    if (!port || !id) return NO_CARDS;

    const waitedInFlight = await waitForInFlight(signal);
    const currentCards = store.cardsByConversation.get(id) ?? NO_CARDS;
    const hasCard = currentCards.some(card => card.id === decisionCardId);
    if (!waitedInFlight && (settledConversationId !== id || !hasCard)) {
      void refresh();
      await waitForInFlight(signal);
    }
    return store.cardsByConversation.get(id) ?? NO_CARDS;
  }

  const stopWatching = port?.watch(() => {
    void refresh();
  });
  watch(conversationId, () => {
    settledConversationId = null;
    void refresh();
  }, { immediate: true });
  onBeforeUnmount(() => {
    generation += 1;
    inFlight = null;
    stopWatching?.();
  });

  return {
    cards: computed(() => store.cardsByConversation.get(conversationId()) ?? NO_CARDS),
    ensureCardsForJump,
  };
}
