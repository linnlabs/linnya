import { describe, expect, it } from 'vitest';

import { route, runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';
import {
  chatCompletionChunk,
  chatToolCallDelta,
  expectChatCompletionsToolRoundTrip,
} from '../__test-helpers__/providerConformanceHarness';

describe('OpenRouter Provider package codec conformance', () => {
  it('由官方 codec 完成 reasoning_details、工具调用、usage 与第二轮回放', async () => {
    const resolvedRoute = route({
      capabilityId: 'ai-sdk:openrouter',
      surface: 'openai_chat_completions',
      authProfile: 'bearer',
      providerModelId: 'anthropic/claude-sonnet-4.6',
    });
    const model = resolvedRoute.endpoint_model_id;
    const reasoningDetail = {
      type: 'reasoning.text',
      text: '先读取文件。',
      signature: 'fixture-signature',
      format: 'anthropic-claude-v1',
      sensitive_should_drop: 'not-durable',
    };
    const result = await runToolRoundTrip({
      resolvedRoute,
      firstResponse: [
        chatCompletionChunk({
          model,
          delta: { reasoning_details: [reasoningDetail] },
          omitCreated: true,
        }),
        chatCompletionChunk({
          model,
          delta: {
            tool_calls: [chatToolCallDelta({
              index: 0,
              id: 'call-1',
              name: 'read_file',
              arguments: '{"path":"/tmp/a"}',
              extra: { type: 'function' },
            })],
          },
          finishReason: 'tool_calls',
          omitCreated: true,
          extra: {
            usage: {
              prompt_tokens: 17,
              completion_tokens: 6,
              total_tokens: 23,
              completion_tokens_details: { reasoning_tokens: 2 },
            },
          },
        }),
      ],
      secondResponse: [
        chatCompletionChunk({
          model,
          delta: { content: '读取完成。' },
          finishReason: 'stop',
          id: 'response-2',
          omitCreated: true,
          extra: { usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 } },
        }),
      ],
    });

    expectChatCompletionsToolRoundTrip(result, {
      model: 'anthropic/claude-sonnet-4.6',
      streamOptions: { include_usage: true },
      reasoningText: '先读取文件。',
      usage: { inputTokens: 17, outputTokens: 6, reasoningTokens: 2 },
      // tool_call_end 上还带 provider continuation，只按 wire 字段断言。
      callAssertion: 'partial',
      messages: [
        { role: 'user', content: '读取文件' },
        {
          role: 'assistant',
          content: null,
          reasoning: '先读取文件。',
          reasoning_details: [{
            type: 'reasoning.text',
            text: '先读取文件。',
            signature: 'fixture-signature',
            format: 'anthropic-claude-v1',
          }],
          tool_calls: [{
            type: 'function',
            id: 'call-1',
            function: { name: 'read_file', arguments: '{"path":"/tmp/a"}' },
          }],
        },
        { role: 'tool', tool_call_id: 'call-1', content: 'file contents' },
      ],
    });
    expect(JSON.stringify(result.replay)).not.toContain('sensitive_should_drop');
  });
});
