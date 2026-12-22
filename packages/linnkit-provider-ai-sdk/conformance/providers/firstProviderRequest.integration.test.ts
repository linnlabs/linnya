import { expect, it, vi } from 'vitest';
import {
  createAiSdkInferenceCapability,
  createAiSdkLanguageModelRegistry,
  type AiSdkLanguageDiagnostic,
} from '@linnlabs/linnkit-provider-ai-sdk';
import {
  chatCompletionChunk,
  collectProviderSurfaceEvents,
  providerSurfaceEventStream,
  providerSurfaceInvocation,
  providerSurfaceRoute,
} from '../fixtures/providerSurfaceCodecFixture';

// 在生产入口求值前观察模块加载，才能同时发现静态引用和准入顺序回退。
const loadCohere = vi.hoisted(() => vi.fn(async () => vi.importActual('@ai-sdk/cohere')));
vi.mock('@ai-sdk/cohere', loadCohere);

it('同一 SDK 并发首用时，两次请求各用自己的凭据并正常完成', async () => {
  const route = providerSurfaceRoute('ai-sdk:deepseek', 'openai_chat_completions', 'bearer');
  const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
    const authorization = new Headers(init?.headers).get('authorization');
    expect(['Bearer first', 'Bearer second']).toContain(authorization);
    const model = route.endpoint_model_id;
    return providerSurfaceEventStream([
      JSON.stringify(chatCompletionChunk({
        model, delta: { role: 'assistant', content: authorization === 'Bearer first' ? '甲' : '乙' },
      })),
      JSON.stringify(chatCompletionChunk({ model, delta: {}, finishReason: 'stop' })),
    ], true);
  });
  const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
    language_models: createAiSdkLanguageModelRegistry(fetch),
  });
  const results = await Promise.all(['first', 'second'].map(secret => {
    const invocation = providerSurfaceInvocation(route);
    return collectProviderSurfaceEvents(capability.stream({
      ...invocation,
      request: {
        ...invocation.request,
        sampling: { max_output_tokens: 128 },
        invocation: { attempt_id: secret, trace_id: secret },
      },
      credential: { profile: 'bearer', secret },
    }));
  }));
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [index, events] of results.entries()) {
    expect(events[0]?.type).toBe('start');
    expect(events).toContainEqual({ type: 'answer_delta', text: ['甲', '乙'][index] });
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' });
  }
});

it('准入被拒时不加载对应 SDK', async () => {
  const route = providerSurfaceRoute('ai-sdk:cohere', 'cohere_chat', 'bearer');
  await expect(createAiSdkLanguageModelRegistry().languageModel({
    ...route, credential: { profile: 'api_key', secret: 'fixture' },
  })).rejects.toThrow('不接受 api_key 凭据');
  expect(loadCohere).not.toHaveBeenCalled();
});

it('加载期间取消不发送请求，加载失败与取消都只结算本次尝试', async () => {
  const route = providerSurfaceRoute('ai-sdk:deepseek', 'openai_chat_completions', 'bearer');
  const request = providerSurfaceInvocation(route);
  const controller = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>();
  const registry = createAiSdkLanguageModelRegistry(fetch);
  const diagnostics: AiSdkLanguageDiagnostic[] = [];
  const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
    language_models: {
      ...registry,
      async languageModel(input) {
        if (controller.signal.aborted) throw new Error('private module path');
        const pending = registry.languageModel(input);
        controller.abort();
        return pending;
      },
    },
    diagnostic_sink: { publish: event => diagnostics.push(event) },
  });

  const cancelled = await collectProviderSurfaceEvents(capability.stream({
    ...request, request: { ...request.request, signal: controller.signal },
  }));
  expect(cancelled).toEqual([
    expect.objectContaining({ type: 'start' }),
    { type: 'failure', kind: 'aborted', code: 'request_aborted', retryable: false },
  ]);
  const failed = await collectProviderSurfaceEvents(capability.stream(request));
  expect(failed).toEqual([
    expect.objectContaining({ type: 'start' }),
    { type: 'failure', kind: 'protocol', code: 'host_request_projection_error', retryable: false },
  ]);
  expect(fetch).not.toHaveBeenCalled();
  expect(diagnostics).toMatchObject([
    { type: 'attempt_observed', retry_count: 0, terminal_event_type: 'failure' },
    { type: 'failure_projected', phase: 'request_projection' },
    { type: 'attempt_observed', retry_count: 1, terminal_event_type: 'failure' },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain('private module path');
});
