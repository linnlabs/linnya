import type { TokenizerPort } from '@linnlabs/linnkit/ports';

type TokenizerMessage = Parameters<TokenizerPort['estimateMessage']>[0];

export interface CachedTokenizerPortOptions {
  readonly maxEntries?: number;
  readonly maxCachedChars?: number;
  readonly maxEntryChars?: number;
  /** 当底层 tokenizer 不按 modelId 区分编码时（如 Linnkit 默认统一 tiktoken 编码），可跨模型共享缓存。 */
  readonly ignoreModelId?: boolean;
}

const DEFAULT_MAX_ENTRIES = 4_096;
const DEFAULT_MAX_CACHED_CHARS = 8_000_000;
const DEFAULT_MAX_ENTRY_CHARS = 512_000;

function readMessageCacheKey(
  message: TokenizerMessage,
  modelScope: string,
  maxEntryChars: number,
): string | null {
  const record = message as unknown as Record<string, unknown>;
  const content = record.content;
  const hasStructuredFields =
    record.tool_calls !== undefined
    || record.assistant_replay_parts !== undefined
    || record.tool_call_id !== undefined
    || record.metadata !== undefined;

  if (!hasStructuredFields && typeof content === 'string') {
    if (content.length > maxEntryChars) return null;
    return `ms\0${modelScope}\0${content}`;
  }

  try {
    const serialized = JSON.stringify([
      modelScope,
      content ?? null,
      record.tool_calls ?? null,
      record.assistant_replay_parts ?? null,
      record.tool_call_id ?? null,
      record.metadata ?? null,
    ]);
    if (!serialized || serialized.length > maxEntryChars) return null;
    return `mc\0${serialized}`;
  } catch {
    return null;
  }
}

/**
 * 为 Host 侧 TokenizerPort 提供有界 LRU 缓存。
 *
 * 多步 Agent 对话中，历史消息与系统提示词在每步上下文构造和遥测估算时都会反复进入
 * WASM tiktoken；按内容键值记忆可避免 O(steps²) 重复 BPE 编码，同时通过条目数和总字符数
 * 双上限严格约束内存占用。
 */
export function createCachedTokenizerPort(
  base: TokenizerPort,
  options: CachedTokenizerPortOptions = {},
): TokenizerPort {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxCachedChars = options.maxCachedChars ?? DEFAULT_MAX_CACHED_CHARS;
  const maxEntryChars = options.maxEntryChars ?? DEFAULT_MAX_ENTRY_CHARS;
  const ignoreModelId = options.ignoreModelId ?? false;

  const cache = new Map<string, number>();
  let cachedChars = 0;

  function getCached(key: string): number | undefined {
    const hit = cache.get(key);
    if (hit === undefined) return undefined;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  function setCached(key: string, value: number): void {
    if (maxEntries <= 0 || maxCachedChars <= 0) return;
    if (key.length > maxCachedChars) return;
    const existing = cache.get(key);
    if (existing !== undefined) {
      cache.delete(key);
      cache.set(key, value);
      return;
    }
    cache.set(key, value);
    cachedChars += key.length;
    while (cache.size > maxEntries || cachedChars > maxCachedChars) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
      cachedChars -= oldestKey.length;
    }
  }

  return {
    estimateText(text, modelId) {
      if (!text) return base.estimateText(text, modelId);
      if (text.length > maxEntryChars) return base.estimateText(text, modelId);
      const modelScope = ignoreModelId ? '' : (modelId ?? '');
      const key = `t\0${modelScope}\0${text}`;
      const hit = getCached(key);
      if (hit !== undefined) return hit;
      const estimated = base.estimateText(text, modelId);
      setCached(key, estimated);
      return estimated;
    },
    estimateMessage(message, modelId) {
      const modelScope = ignoreModelId ? '' : (modelId ?? '');
      const key = readMessageCacheKey(message, modelScope, maxEntryChars);
      if (key === null) return base.estimateMessage(message, modelId);
      const hit = getCached(key);
      if (hit !== undefined) return hit;
      const estimated = base.estimateMessage(message, modelId);
      setCached(key, estimated);
      return estimated;
    },
  };
}
