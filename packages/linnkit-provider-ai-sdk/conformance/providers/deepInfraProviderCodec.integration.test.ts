import { describe, it } from 'vitest';

import { route, runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';
import {
  chatCompletionChunk,
  chatToolCallDelta,
  expectChatCompletionsToolRoundTrip,
} from '../__test-helpers__/providerConformanceHarness';

describe('DeepInfra Provider package codec conformance', () => {
  it('由官方 codec 完成 reasoning、工具调用、usage 修正与第二轮回放', async () => {
    const resolvedRoute = route({
      capabilityId: 'ai-sdk:deepinfra',
      surface: 'openai_chat_completions',
      authProfile: 'bearer',
      providerModelId: 'google/gemma-3-27b-it',
      endpointId: 'deepinfra',
      baseUrl: 'https://api.deepinfra.com/v1',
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
              extra: { type: 'function' },
            })],
          },
          finishReason: 'tool_calls',
          extra: {
            usage: {
              prompt_tokens: 17,
              completion_tokens: 6,
              total_tokens: 23,
              completion_tokens_details: { reasoning_tokens: 9 },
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
          created: 2,
          extra: { usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 } },
        }),
      ],
    });

    expectChatCompletionsToolRoundTrip(result, {
      model: 'google/gemma-3-27b-it',
      url: 'https://api.deepinfra.com/v1/openai/chat/completions',
      reasoningText: '先读取文件。',
      // outputTokens 含 reasoning：6 个可见 token + 9 个 reasoning token。
      usage: { inputTokens: 17, outputTokens: 15, reasoningTokens: 9 },
      messages: [
        { role: 'user', content: '读取文件' },
        {
          role: 'assistant',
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
