import { computed, onBeforeUnmount, watch, type ComputedRef, type Ref } from 'vue';
import type { RunCardsCache } from './runCardsCache';

export interface RunCardsRequest {
  readonly conversationId: string;
  readonly rootRunIds: readonly string[];
}

export interface RunCardsPort<TCard> {
  list(request: RunCardsRequest): Promise<readonly TCard[]>;
  act(card: TCard, actionId: string, request: RunCardsRequest): Promise<void>;
  /** 数据有变化时回调，用于刷新卡片；返回取消订阅。 */
  watch(onChange: () => void): () => void;
}

export interface RunCardsState<TCard> {
  readonly cards: ComputedRef<readonly TCard[]>;
  act(card: TCard, actionId: string): Promise<void>;
}

/**
 * 回答末尾按“会话 + 运行”读取一轮建了或改了哪些对象，变化时重读；
 * 定时任务与自定义 Agent 卡片只提供各自的 port、缓存和类型，调度规则留在这里。
 */
export function useRunCards<TCard>(input: {
  readonly label: string;
  readonly port: RunCardsPort<TCard> | null;
  readonly cache: RunCardsCache<TCard>;
  readonly conversationId: string | null;
  readonly rootRunIds: Ref<readonly string[]>;
  readonly enabled: Ref<boolean>;
}): RunCardsState<TCard> {
  const entry = computed(() => {
    if (!input.port || !input.conversationId || input.rootRunIds.value.length === 0) return null;
    return input.cache.entry(JSON.stringify([input.conversationId, ...input.rootRunIds.value]));
  });
  let generation = 0;

  function refresh(): void {
    const target = entry.value;
    if (!input.port || !input.conversationId || !target || !input.enabled.value) return;
    const current = ++generation;
    void input.port.list({ conversationId: input.conversationId, rootRunIds: input.rootRunIds.value })
      .then((cards) => {
        if (current === generation) target.value = cards;
      })
      .catch((error: unknown) => {
        console.warn(`[${input.label}] 读取本轮结果失败`, { error });
      });
  }

  watch([entry, input.enabled], refresh, { immediate: true });
  const stopWatching = input.port?.watch(refresh) ?? null;
  onBeforeUnmount(() => {
    generation += 1;
    stopWatching?.();
  });

  return {
    cards: computed(() => (input.enabled.value ? entry.value?.value ?? [] : [])),
    async act(card, actionId) {
      if (!input.port || !input.conversationId) return;
      try {
        await input.port.act(card, actionId, {
          conversationId: input.conversationId,
          rootRunIds: [...input.rootRunIds.value],
        });
      } catch (error: unknown) {
        console.warn(`[${input.label}] 卡片操作失败`, { actionId, error });
      }
    },
  };
}
