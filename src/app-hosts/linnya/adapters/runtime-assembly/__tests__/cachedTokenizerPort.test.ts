import { describe, expect, it, vi } from 'vitest';
import { llm } from '@linnlabs/linnkit/runtime-kernel';
import { ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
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
      const toolCalls = 'tool_calls' in message ? message.tool_calls : undefined;
      return 5 + contentLen + (toolCalls?.length ?? 0) * 10 + (modelId?.length ?? 0);
    },
  };
  return { port, counts };
}

describe('createCachedTokenizerPort', () => {
  it('默认分词器跨历史与最终请求复用纯正文，工具、回放与文本开销逐条对照真实分词', () => {
    const base = llm.createDefaultTokenizerPort({ encoding: 'cl100k_base' });
    const estimateMessage = vi.fn((message: TokenizerMessage) => base.estimateMessage(message));
    const cached = createCachedTokenizerPort({
      estimateMessage, estimateText: text => base.estimateText(text),
    }, { linnkitDefault: true });
    const content = '这条答复包含一段 Markdown。';
    const history = {
      id: 'answer-1', timestamp: 1, role: 'assistant', type: 'final_answer', content,
      metadata: { completion_reason: 'terminal' },
    } satisfies TokenizerMessage;
    const projected = { role: 'assistant', content } satisfies TokenizerMessage;
    expect(cached.estimateMessage(history, 'one')).toBe(base.estimateMessage(history));
    expect(cached.estimateMessage(projected, 'two')).toBe(base.estimateMessage(projected));
    expect(estimateMessage).toHaveBeenCalledTimes(1);

    const id = ToolCallIdSchema.parse('read-document');
    const tool = { id, type: 'function' as const, function: { name: 'read_file', arguments: '{}' } };
    const messages: TokenizerMessage[] = [
      { ...history, metadata: { tool_calls: [tool] } },
      { ...history, metadata: { assistant_replay_parts: [{ type: 'reasoning', text: 'thinking' }] } },
      { ...history, metadata: { tool_call_id: id } },
      { ...projected, tool_calls: [tool] },
      { ...projected, assistant_replay_parts: [{ type: 'text', text: 'only this replay' }] },
      { role: 'tool', tool_call_id: id, content },
      { role: 'user', content: `\0t\0${content}` },
    ];
    const toolHistory = { ...history, metadata: { ...history.metadata, tool_calls: [tool] } };
    expect(cached.estimateMessage(toolHistory)).toBe(base.estimateMessage(toolHistory));
    expect(cached.estimateMessage({ ...projected, tool_calls: [tool] })).toBe(base.estimateMessage(toolHistory));
    expect(estimateMessage).toHaveBeenCalledTimes(2);
    expect(cached.estimateText(content)).toBe(base.estimateText(content));
    for (const message of messages) {
      expect(cached.estimateMessage(message)).toBe(base.estimateMessage(message));
    }
  });

  it('自定义估算保留角色差异，即使相同文字出现在用户提问和助手答复中', () => {
    const cached = createCachedTokenizerPort({
      estimateText: text => text.length,
      estimateMessage: message => message.role === 'user' ? 3 : 5,
    });
    expect(cached.estimateMessage({ role: 'user', content: '重复原文' })).toBe(3);
    expect(cached.estimateMessage({ role: 'assistant', content: '重复原文' })).toBe(5);
  });

  it('caches repeated estimateText and estimateMessage calls while distinguishing modelId and structured fields', () => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port);

    expect(cached.estimateText('hello world', 'model-a')).toBe(11 + 7);
    expect(cached.estimateText('hello world', 'model-a')).toBe(11 + 7);
    expect(counts.text).toBe(1);

    expect(cached.estimateText('hello world', 'model-b')).toBe(11 + 7);
    expect(counts.text).toBe(2);

    const msgPlain: TokenizerMessage = { role: 'user', content: 'same content' };
    const msgWithTools: TokenizerMessage = {
      role: 'assistant',
      content: 'same content',
      tool_calls: [{ id: 'tc-1', type: 'function', function: { name: 'ls', arguments: '{}' } }],
    };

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

  it('重读中间一项后，长消息一次替换多条历史时保留最近命中项', () => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port, { linnkitDefault: true, maxCachedChars: 3 * (128 + 1) });
    const read = (content: string) => cached.estimateMessage({ role: 'user', content });
    for (const text of ['甲', '乙', '丙', '乙', '新'.repeat(130)]) read(text);
    expect(counts.message).toBe(4);
    read('乙');
    read('新'.repeat(130));
    expect(counts.message).toBe(4);
    read('甲');
    read('丙');
    expect(counts.message).toBe(6);
  });

  it.each([
    { maxEntries: 32, maxCachedChars: 8000 },
    { maxEntries: 100, maxCachedChars: 32 * (128 + 4) },
  ])('上下文和遥测同序遍历超出容量的历史时仍复用估算，且不突破条数和字符预算 $maxEntries/$maxCachedChars', options => {
    const { port, counts } = createCountingTokenizer();
    const cached = createCachedTokenizerPort(port, { ...options, linnkitDefault: true });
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
    const msg: TokenizerMessage = {
      id: 'example', role: 'user', type: 'user_input', timestamp: 1, content: 'hi', metadata: circular,
    };

    expect(cached.estimateMessage(msg, 'm1')).toBe(5 + 2 + 2);
    expect(cached.estimateMessage(msg, 'm1')).toBe(5 + 2 + 2);
    expect(counts.message).toBe(2);
  });
});
