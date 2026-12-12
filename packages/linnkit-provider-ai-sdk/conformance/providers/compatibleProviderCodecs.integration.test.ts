import { describe, it } from 'vitest';

import { route, runToolRoundTrip } from '../fixtures/dedicatedProviderCodecFixture';
import {
  chatCompletionChunk,
  chatToolCallDelta,
  expectChatCompletionsToolRoundTrip,
} from '../__test-helpers__/providerConformanceHarness';

const COMPATIBLE_PROVIDERS = [
  {
    id: 'siliconflow',
    baseUrl: 'https://api.siliconflow.com/v1',
    modelId: 'zai-org/GLM-5.2',
  },
  {
    id: 'siliconflow-cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    modelId: 'zai-org/GLM-5.2',
  },
  {
    id: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelId: 'nvidia/llama-3.3-nemotron-super-49b-v1',
  },
  {
    id: 'modelscope',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    modelId: 'ZhipuAI/GLM-4.6',
  },
] as const;

describe('OpenAI-compatible formal Provider codec conformance', () => {
  it.each(COMPATIBLE_PROVIDERS)(
    '$id 共享第三方 codec 完成 reasoning、工具、usage 与两轮回放',
    async provider => {
      const resolvedRoute = route({
        capabilityId: 'ai-sdk:openai-compatible',
        surface: 'openai_chat_completions',
        authProfile: 'bearer',
        endpointId: provider.id,
        baseUrl: provider.baseUrl,
        providerModelId: provider.modelId,
      });
      const result = await runToolRoundTrip({
        resolvedRoute,
        firstResponse: [
          chatCompletionChunk({
            model: provider.modelId,
            delta: { reasoning_content: '先读取文件。' },
          }),
          chatCompletionChunk({
            model: provider.modelId,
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
                completion_tokens_details: { reasoning_tokens: 2 },
              },
            },
          }),
        ],
        secondResponse: [
          chatCompletionChunk({
            model: provider.modelId,
            delta: { content: '读取完成。' },
            finishReason: 'stop',
            id: 'response-2',
            created: 2,
            extra: { usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 } },
          }),
        ],
      });

      expectChatCompletionsToolRoundTrip(result, {
        model: provider.modelId,
        url: `${provider.baseUrl}/chat/completions`,
        streamOptions: { include_usage: true },
        reasoningText: '先读取文件。',
        usage: { inputTokens: 17, outputTokens: 6, reasoningTokens: 2 },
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
    }
  );
});
