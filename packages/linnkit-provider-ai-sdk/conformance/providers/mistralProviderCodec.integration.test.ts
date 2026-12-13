import { describe, it } from 'vitest';

import { route, runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';
import {
  chatCompletionChunk,
  chatToolCallDelta,
  expectChatCompletionsToolRoundTrip,
} from '../__test-helpers__/providerConformanceHarness';

describe('dedicated Provider package codec conformance', () => {
  it('Mistral 由官方 codec 完成 reasoning、工具调用、usage 与第二轮回放', async () => {
    const resolvedRoute = route({
      capabilityId: 'ai-sdk:mistral',
      surface: 'openai_chat_completions',
      authProfile: 'bearer',
      providerModelId: 'mistral-small-latest',
    });
    const model = resolvedRoute.endpoint_model_id;
    const result = await runToolRoundTrip({
      resolvedRoute,
      firstResponse: [
        chatCompletionChunk({
          model,
          delta: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: [{ type: 'text', text: '先读取文件。' }] },
            ],
          },
        }),
        chatCompletionChunk({
          model,
          delta: {
            tool_calls: [chatToolCallDelta({
              id: 'call-1',
              name: 'read_file',
              arguments: '{"path":"/tmp/a"}',
            })],
          },
          finishReason: 'tool_calls',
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
          delta: { role: 'assistant', content: '读取完成。' },
          finishReason: 'stop',
          id: 'response-2',
          created: 2,
          extra: { usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 } },
        }),
      ],
    });

    expectChatCompletionsToolRoundTrip(result, {
      model: 'mistral-small-latest',
      reasoningText: '先读取文件。',
      usage: { inputTokens: 17, outputTokens: 6, reasoningTokens: 2 },
      messages: [
        { role: 'user', content: [{ type: 'text', text: '读取文件' }] },
        {
          role: 'assistant',
          content: [{
            type: 'thinking',
            thinking: [{ type: 'text', text: '先读取文件。' }],
            closed: true,
          }],
          tool_calls: [{
            type: 'function',
            id: 'call-1',
            function: { name: 'read_file', arguments: '{"path":"/tmp/a"}' },
          }],
        },
        {
          role: 'tool',
          name: 'read_file',
          tool_call_id: 'call-1',
          content: 'file contents',
        },
      ],
    });
  });
});
