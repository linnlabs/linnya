import { shallowRef, type ShallowRef } from 'vue';

const MAX_ENTRIES = 300;

export interface RunCardsCache<TCard> {
  entry(key: string): ShallowRef<readonly TCard[]>;
}

/** 每个卡片 feature 各自持有一份缓存；按“会话 + 运行”保留结果，虚拟列表重挂载时同步拿到。 */
export function createRunCardsCache<TCard>(): RunCardsCache<TCard> {
  const cache = new Map<string, ShallowRef<readonly TCard[]>>();

  function entry(key: string): ShallowRef<readonly TCard[]> {
    const existing = cache.get(key);
    if (existing) {
      cache.delete(key);
      cache.set(key, existing);
      return existing;
    }
    const created = shallowRef<readonly TCard[]>([]);
    cache.set(key, created);
    while (cache.size > MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return created;
  }

  return { entry };
}
