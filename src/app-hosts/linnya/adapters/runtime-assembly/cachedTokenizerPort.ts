import type { TokenizerPort } from '@linnlabs/linnkit/ports';

type TokenizerMessage = Parameters<TokenizerPort['estimateMessage']>[0];

export interface CachedTokenizerPortOptions {
  readonly maxEntries?: number;
  readonly maxCachedChars?: number;
  readonly maxEntryChars?: number;
  /** 当底层 tokenizer 不按 modelId 区分编码时（如 Linnkit 默认统一 tiktoken 编码），可跨模型共享缓存。 */
  readonly ignoreModelId?: boolean;
}

const DEFAULT_MAX_ENTRIES = 8_192;
const DEFAULT_MAX_CACHED_CHARS = 8_000_000;
const DEFAULT_MAX_ENTRY_CHARS = 512_000;
const REPLACEMENT_INTERVAL = 4;

function readMessageCacheKey(
  message: TokenizerMessage,
  modelScope: string,
  maxEntryChars: number,
): string | null {
  const { content } = message;
  const toolCalls = 'tool_calls' in message ? message.tool_calls : undefined;
  const replayParts = 'assistant_replay_parts' in message ? message.assistant_replay_parts : undefined;
  const toolCallId = 'tool_call_id' in message ? message.tool_call_id : undefined;
  const metadata = 'metadata' in message ? message.metadata : undefined;
  const hasStructuredFields =
    toolCalls !== undefined
    || replayParts !== undefined
    || toolCallId !== undefined
    || metadata !== undefined;

  if (!hasStructuredFields && typeof content === 'string') {
    if (content.length > maxEntryChars) return null;
    return `ms\0${modelScope}\0${content}`;
  }

  try {
    const serialized = JSON.stringify([
      modelScope,
      content ?? null,
      toolCalls ?? null,
      replayParts ?? null,
      toolCallId ?? null,
      metadata ?? null,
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
  let replacementCandidates = 0;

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
    // 历史会被按同一顺序遍历多次。满时每次都写会恰好逐出下一条，整轮重新分词。
    // 仅在需要淘汰时降低接纳频率。每四次替换一次，在长扫描复用与新对话填充之间折中。
    if (cache.size >= maxEntries || cachedChars + key.length > maxCachedChars) {
      if (replacementCandidates++ % REPLACEMENT_INTERVAL !== 0) return;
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
