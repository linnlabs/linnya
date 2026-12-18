import { describe, expect, it } from 'vitest';
import type { TokenizerPort } from '@linnlabs/linnkit/ports';
import { createCachedTokenizerPort } from '../cachedTokenizerPort';

type TokenizerMessage = Parameters<TokenizerPort['estimateMessage']>[0];

function createCountingTokenizer(): {
  readonly port: TokenizerPort;
  readonly counts: { text: number; message: number };
} {
  const counts = { text: 0, message: 0 };
  const port: TokenizerPort = {
    estimateText(text, modelId) {
      counts.text += 1;
      return text.length + (modelId?.length ?? 0);
    },
    estimateMessage(message, modelId) {
      counts.message += 1;
      const contentLen = typeof message.content === 'string' ? message.content.length : 0;
      const toolCalls = (message as unknown as { tool_calls?: unknown[] }).tool_calls;
      return 5 + contentLen + (toolCalls?.length ?? 0) * 10 + (modelId?.length ?? 0);
    },
  };
  return { port, counts };
}

describe('createCachedTokenizerPort', () => {
  it('caches repeated estimateText and estimateMessage calls while distinguishing modelId and structured fields', () => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port);

    expect(cached.estimateText('hello world', 'model-a')).toBe(11 + 7);
    expect(cached.estimateText('hello world', 'model-a')).toBe(11 + 7);
    expect(counts.text).toBe(1);

    expect(cached.estimateText('hello world', 'model-b')).toBe(11 + 7);
    expect(counts.text).toBe(2);

    const msgPlain = { role: 'user', content: 'same content' } as unknown as TokenizerMessage;
    const msgWithTools = {
      role: 'assistant',
      content: 'same content',
      tool_calls: [{ id: 'tc-1', type: 'function', function: { name: 'ls', arguments: '{}' } }],
    } as unknown as TokenizerMessage;

    expect(cached.estimateMessage(msgPlain, 'model-a')).toBe(5 + 12 + 7);
    expect(cached.estimateMessage(msgPlain, 'model-a')).toBe(5 + 12 + 7);
    expect(counts.message).toBe(1);

    expect(cached.estimateMessage(msgWithTools, 'model-a')).toBe(5 + 12 + 10 + 7);
    expect(cached.estimateMessage(msgWithTools, 'model-a')).toBe(5 + 12 + 10 + 7);
    expect(counts.message).toBe(2);
  });

  it('shares cache across modelIds when ignoreModelId is true and enforces LRU bounds + oversized bypass', () => {
    const { port, counts } = createCountingTokenizer();
    const modelAgnosticBase: TokenizerPort = {
      estimateText(text) {
        counts.text += 1;
        return text.length;
      },
      estimateMessage(message) {
        counts.message += 1;
        return typeof message.content === 'string' ? message.content.length : 0;
      },
    };
    const cached = createCachedTokenizerPort(modelAgnosticBase, {
      ignoreModelId: true,
      maxEntries: 2,
      maxEntryChars: 10,
      maxCachedChars: 100,
    });

    // Cross-model sharing
    expect(cached.estimateText('abc', 'gpt-5')).toBe(3);
    expect(cached.estimateText('abc', 'claude-4')).toBe(3);
    expect(counts.text).toBe(1);

    // LRU eviction when maxEntries=2
    cached.estimateText('def', 'gpt-5'); // cache: [abc, def]
    cached.estimateText('abc', 'gpt-5'); // touch abc -> cache: [def, abc]
    cached.estimateText('ghi', 'gpt-5'); // evicts def -> cache: [abc, ghi]
    expect(counts.text).toBe(3);
    cached.estimateText('abc', 'gpt-5'); // hit
    expect(counts.text).toBe(3);
    cached.estimateText('def', 'gpt-5'); // miss
    expect(counts.text).toBe(4);

    // Oversized string bypasses cache without evicting existing entries
    expect(cached.estimateText('01234567890', 'gpt-5')).toBe(11);
    expect(cached.estimateText('01234567890', 'gpt-5')).toBe(11);
    expect(counts.text).toBe(6);

    // Empty string delegates directly without throwing
    expect(cached.estimateText('', 'gpt-5')).toBe(0);
    expect(port.estimateText).toBeDefined();
  });

  it.each([
    { maxEntries: 32, maxCachedChars: 8000 },
    { maxEntries: 100, maxCachedChars: 32 * 8 },
  ])('上下文和遥测同序遍历超出容量的历史时仍复用估算，且不突破条数和字符预算 $maxEntries/$maxCachedChars', options => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port, options);
    const history: TokenizerMessage[] = Array.from({ length: 34 }, (_, i) => ({
      role: 'user', content: `问题${i.toString().padStart(2, '0')}`,
    }));
    const estimate = () => history.reduce((total, message) => total + cached.estimateMessage(message), 0);
    const total = estimate();
    for (let pass = 0; pass < 3; pass++) {
      const before = counts.message;
      expect(estimate()).toBe(total);
      const misses = counts.message - before;
      expect(misses).toBeGreaterThanOrEqual(history.length - 32);
      expect(misses).toBeLessThan(history.length / 2);
    }
  });

  it('按序重读两倍缓存容量的短消息时，完整计数并复用部分旧历史', () => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port, { maxEntries: 128 });
    const messages = Array.from({ length: 256 }, (_, i) => `第${i}条历史`);
    for (const text of messages) cached.estimateText(text);
    const before = counts.text;
    for (const text of messages) expect(cached.estimateText(text)).toBe(text.length);
    expect(counts.text - before).toBeLessThan(messages.length * 0.8);
  });

  it('falls back cleanly when message metadata contains circular references', () => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const msg = { role: 'user', content: 'hi', metadata: circular } as unknown as TokenizerMessage;

    expect(cached.estimateMessage(msg, 'm1')).toBe(5 + 2 + 2);
    expect(cached.estimateMessage(msg, 'm1')).toBe(5 + 2 + 2);
    expect(counts.message).toBe(2);
  });
});
