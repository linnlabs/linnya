import type { TokenizerPort } from '@linnlabs/linnkit/ports';

type TokenizerMessage = Parameters<TokenizerPort['estimateMessage']>[0];

interface CacheEntry {
  readonly key: string;
  readonly value: number;
  older?: CacheEntry;
  newer?: CacheEntry;
}

export interface CachedTokenizerPortOptions {
  readonly maxEntries?: number;
  readonly maxCachedChars?: number;
  readonly maxEntryChars?: number;
  /** 当底层 tokenizer 不按 modelId 区分编码时（如 Linnkit 默认统一 tiktoken 编码），可跨模型共享缓存。 */
  readonly ignoreModelId?: boolean;
  /** 仅当 base 确为 Linnkit 默认估算器时，跨模型和等价的纯文本历史共享。 */
  readonly linnkitDefault?: boolean;
}

// 按短键的索引成本一起扣减预算，不能用扩大条数的方式额外留住同等数量的长正文。
const DEFAULT_MAX_ENTRIES = 8_192;
const LINNKIT_MAX_ENTRIES = 32_768;
const ENTRY_OVERHEAD_CHARS = 128;
const DEFAULT_MAX_CACHED_CHARS = 8_000_000;
const DEFAULT_MAX_ENTRY_CHARS = 512_000;
const REPLACEMENT_INTERVAL = 4;

function structuredKey(fields: readonly unknown[], maxEntryChars: number): string | null {
  try {
    const serialized = JSON.stringify(fields);
    return serialized.length > maxEntryChars ? null : `\0c${serialized}`;
  } catch {
    // 不能序列化的自定义消息仍交给底层分词器。
    return null;
  }
}

function readDefaultMessageKey(message: TokenizerMessage, maxEntryChars: number): string | null {
  const { content } = message;
  // 与 Linnkit 默认估算器对齐。持久历史使用 metadata，最终请求把同一组字段放在顶层。
  const metadata = 'metadata' in message ? message.metadata : undefined;
  const toolCalls = ('tool_calls' in message ? message.tool_calls : undefined) ?? metadata?.tool_calls;
  const toolCallId = ('tool_call_id' in message ? message.tool_call_id : undefined) ?? metadata?.tool_call_id;
  const directReplay = 'assistant_replay_parts' in message ? message.assistant_replay_parts : undefined;
  const replayParts = directReplay?.length ? directReplay : metadata?.assistant_replay_parts;
  if (toolCalls !== undefined || replayParts !== undefined || toolCallId !== undefined || content === null) {
    return structuredKey([content, toolCalls, replayParts, toolCallId], maxEntryChars);
  }

  // 直接用正文查表，避免每次命中再拼长字符串。NUL 前缀留给带类型的输入。
  return content.startsWith('\0') ? `\0m${content}` : content;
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
  const useDefaultKeys = options.linnkitDefault === true;
  const maxEntries = options.maxEntries ?? (useDefaultKeys ? LINNKIT_MAX_ENTRIES : DEFAULT_MAX_ENTRIES);
  const maxCachedChars = options.maxCachedChars ?? DEFAULT_MAX_CACHED_CHARS;
  const maxEntryChars = options.maxEntryChars ?? DEFAULT_MAX_ENTRY_CHARS;
  const entryCost = useDefaultKeys ? ENTRY_OVERHEAD_CHARS : 0;
  const ignoreModelId = useDefaultKeys || options.ignoreModelId;

  const cache = new Map<string, CacheEntry>();
  let oldest: CacheEntry | undefined;
  let newest: CacheEntry | undefined;
  let cachedChars = 0;
  let replacementCandidates = 0;

  // 长历史在裁剪、计量时会同序命中多遍。只移动链上的位置，避免 Map 反复删插后重建整张索引。
  function append(entry: CacheEntry): void {
    entry.older = newest;
    entry.newer = undefined;
    if (newest) newest.newer = entry;
    else oldest = entry;
    newest = entry;
  }

  function getCached(key: string): number | undefined {
    const hit = cache.get(key);
    if (!hit) return undefined;
    if (hit.newer) {
      hit.newer.older = hit.older;
      if (hit.older) hit.older.newer = hit.newer;
      else oldest = hit.newer;
      append(hit);
    }
    return hit.value;
  }

  function setCached(key: string, value: number): void {
    if (maxEntries <= 0 || maxCachedChars <= 0) return;
    const cost = key.length + entryCost;
    if (cost > maxCachedChars) return;
    // 历史会被按同一顺序遍历多次。满时每次都写会恰好逐出下一条，整轮重新分词。
    // 仅在需要淘汰时降低接纳频率。每四次替换一次，在长扫描复用与新对话填充之间折中。
    if (cache.size >= maxEntries || cachedChars + cost > maxCachedChars) {
      if (replacementCandidates++ % REPLACEMENT_INTERVAL !== 0) return;
    }
    // V8 的切片与拼接字符串会持有原文。仅在接纳时复制，命中后移动的仍是独立键。
    const ownedKey = structuredClone(key);
    const entry: CacheEntry = { key: ownedKey, value, older: undefined, newer: undefined };
    cache.set(ownedKey, entry);
    append(entry);
    cachedChars += cost;
    while (oldest && (cache.size > maxEntries || cachedChars > maxCachedChars)) {
      cache.delete(oldest.key);
      cachedChars -= oldest.key.length + entryCost;
      oldest = oldest.newer;
      if (oldest) oldest.older = undefined;
      else newest = undefined;
    }
  }

  return {
    estimateText(text, modelId) {
      if (!text) return base.estimateText(text, modelId);
      if (text.length > maxEntryChars) return base.estimateText(text, modelId);
      const modelScope = ignoreModelId ? '' : JSON.stringify(modelId ?? null);
      const key = `\0t${modelScope}\0${text}`;
      const hit = getCached(key);
      if (hit !== undefined) return hit;
      const estimated = base.estimateText(text, modelId);
      setCached(key, estimated);
      return estimated;
    },
    estimateMessage(message, modelId) {
      if (message.content && message.content.length > maxEntryChars) return base.estimateMessage(message, modelId);
      const key = useDefaultKeys
        ? readDefaultMessageKey(message, maxEntryChars)
        : structuredKey([ignoreModelId ? null : modelId, message], maxEntryChars);
      if (key === null) return base.estimateMessage(message, modelId);
      const hit = getCached(key);
      if (hit !== undefined) return hit;
      const estimated = base.estimateMessage(message, modelId);
      setCached(key, estimated);
      return estimated;
    },
  };
}
