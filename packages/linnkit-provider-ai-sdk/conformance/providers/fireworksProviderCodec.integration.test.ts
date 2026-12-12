import { describe, it } from 'vitest';

import { route, runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';
import {
  chatCompletionChunk,
  chatToolCallDelta,
  expectChatCompletionsToolRoundTrip,
} from '../__test-helpers__/providerConformanceHarness';

describe('Fireworks Provider package codec conformance', () => {
  it('由官方 codec 完成 reasoning、工具调用、usage 与第二轮回放', async () => {
    const resolvedRoute = route({
      capabilityId: 'ai-sdk:fireworks',
      surface: 'openai_chat_completions',
      authProfile: 'bearer',
      providerModelId: 'accounts/fireworks/models/kimi-k2p5',
    });
    const model = resolvedRoute.endpoint_model_id;
    const result = await runToolRoundTrip({
      resolvedRoute,
      firstResponse: [
        chatCompletionChunk({ model, delta: { reasoning_content: '先读取文件。' } }),
        chatCompletionChunk({
          model,
          delta: {
            tool_calls: [chatToolCallDelta({
              index: 0,
              id: 'call-1',
              name: 'read_file',
              arguments: '{"path":"/tmp/a"}',
            })],
          },
          finishReason: 'tool_calls',
          extra: { usage: { prompt_tokens: 17, completion_tokens: 6, total_tokens: 23 } },
        }),
      ],
      secondResponse: [
        chatCompletionChunk({
          model,
          delta: { content: '读取完成。' },
          finishReason: 'stop',
          id: 'response-2',
          created: 2,
          extra: { usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 } },
        }),
      ],
    });

    expectChatCompletionsToolRoundTrip(result, {
      model: 'accounts/fireworks/models/kimi-k2p5',
      reasoningText: '先读取文件。',
      usage: { inputTokens: 17, outputTokens: 6 },
      messages: [
        { role: 'user', content: '读取文件' },
        {
          role: 'assistant',
          content: null,
          reasoning_content: '先读取文件。',
          tool_calls: [{
            type: 'function',
            id: 'call-1',
            function: { name: 'read_file', arguments: '{"path":"/tmp/a"}' },
          }],
        },
        { role: 'tool', tool_call_id: 'call-1', content: 'file contents' },
      ],
    });
  });
});
