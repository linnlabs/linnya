import { describe, expect, it, onTestFinished } from 'vitest';
import type { AuditEnvelope } from '@linnlabs/linnkit/contracts';
import { startProviderStreamServer } from '@linnlabs/linnkit-provider-ai-sdk/conformance';
import { buildModelInferenceRoute, findLanguageInferenceRouteProfileForRoute } from '@app/schemas/model-inference';
import {
  createLinnyaAuditRuntime,
  flushLinnyaAudit,
  readLlmResponseAuditObservation,
  resetLlmAuditForTest,
  runWithLlmAuditContext,
} from 'src/domains/audit';
import type { ModelConfig } from 'src/domains/model-catalog';
import { createInMemoryProviderOutboundDiagnostics } from 'src/domains/provider-diagnostics/features/provider-outbound';
import { createDefaultHostInferencePort } from '../orchestration/createDefaultHostInferencePort';

const surfaces = ['ollama_chat', 'openai_chat_completions'] as const;

async function startAttempt(surface: typeof surfaces[number], response: 'open' | 'finish' | 'failure') {
  const { route, disconnected, close } = await startProviderStreamServer(surface, response);
  onTestFinished(close);
  const profile = findLanguageInferenceRouteProfileForRoute({ api_surface: surface, capability_id: route.capability_id });
  const model: ModelConfig = {
    id: route.model_id,
    model_name: route.endpoint_model_id,
    display_name: 'Stream fixture',
    description: '',
    catalog_source: 'user',
    capabilities: ['chat'],
    ui_visibility: ['chat'],
    inference_route: buildModelInferenceRoute({
      profile_id: profile.id,
      endpoint_id: route.endpoint_id,
      endpoint_model_id: route.endpoint_model_id,
      base_url: route.base_url,
      auth_profile: route.credential_profile,
      input_support: { user_image: false, tool_result_image: false },
      usage: { response_usage: 'provider_reported_optional' },
      continuation: { tool_replay: 'optional' },
    }),
  };
  const outbound = createInMemoryProviderOutboundDiagnostics();
  const port = createDefaultHostInferencePort({
    model_catalog: { getModel: () => model, getInferenceRouteProfileId: () => profile.id },
    credential_resolver: { resolve: async () => ({ profile: 'bearer', secret: 'fixture-secret' }) },
    resolve_provider_connection_id: () => undefined,
    outbound_diagnostics: outbound,
  });
  const envelopes: AuditEnvelope[] = [];
  createLinnyaAuditRuntime({
    level: 'response',
    readRunLevel: async () => 'response',
    sink: { emit: envelope => { envelopes.push(envelope); } },
  });
  onTestFinished(resetLlmAuditForTest);
  const caller = new AbortController();
  const events = port.stream({
    model_id: model.id,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'PRIVATE_PROMPT' }] }],
    tools: [], tool_choice: 'none', sampling: { max_output_tokens: 64 },
    invocation: { trace_id: 'trace-1', attempt_id: 'attempt-1' },
    signal: caller.signal,
  });
  return { events, caller, disconnected, outbound, envelopes };
}

// 断连由服务端 socket close 事件异步观察到；默认 1 秒在满负载的 CI 机器上不够（导入阶段就要十几分钟），
// 这里断言的是“最终会断开”，不是断开有多快，所以放宽等待时限。
const DISCONNECT_POLL = { timeout: 5_000 } as const;

describe.each(surfaces)('%s Host 流终态', surface => {
  it.each(['break', 'return', 'throw', 'abort', 'abort-break', 'finish', 'failure'])(
    '%s 只收口一次，并区分消费方退出、用户取消和上游失败', async exit => {
      const response = exit === 'finish' || exit === 'failure' ? exit : 'open';
      const { events, caller, disconnected, outbound, envelopes } = await startAttempt(surface, response);
      const terminals: string[] = [];
      async function consume() {
        for await (const event of events) {
          if (event.type === 'finish' || event.type === 'failure') {
            terminals.push(event.type);
            break;
          }
          if (event.type !== 'answer_delta' || response !== 'open') continue;
          if (exit === 'return') return;
          if (exit === 'throw') throw new Error('PRIVATE_CONSUMER_ERROR');
          if (exit === 'abort' || exit === 'abort-break') caller.abort();
          if (exit !== 'abort') break;
        }
      }
      await runWithLlmAuditContext({ conversationId: 'conversation-1', runId: 'run-1' }, async () => {
        if (exit === 'throw') await expect(consume()).rejects.toThrow('PRIVATE_CONSUMER_ERROR');
        else await consume();
        await flushLinnyaAudit();
      });
      if (response === 'open') {
        await expect.poll(disconnected, DISCONNECT_POLL).toBe(true);
        expect(terminals).toEqual(exit === 'abort' ? ['failure'] : []);
      } else {
        expect(terminals).toEqual([response]);
      }
      const status = exit === 'finish' ? 'succeeded' : 'failed';
      const snapshot = outbound.readLatest();
      expect(snapshot).toMatchObject({ status, completed_at: expect.any(String), duration_ms: expect.any(Number) });
      expect(envelopes.map(readLlmResponseAuditObservation)).toMatchObject([
        { attemptId: 'attempt-1', outcome: status, ...(snapshot?.failure && { failure: snapshot.failure }) },
      ]);
      if (exit === 'failure') expect(snapshot?.failure).toMatchObject({ kind: 'provider', code: 'provider_http_400' });
      if (response === 'open') {
        expect(snapshot?.failure).toEqual({
          kind: 'aborted',
          code: exit === 'abort' || exit === 'abort-break' ? 'request_aborted' : 'stream_consumer_closed',
          retryable: false,
        });
        expect(snapshot?.usage).toEqual({ provenance: 'not_reported' });
      }
      expect(JSON.stringify([snapshot, envelopes])).not.toMatch(/PRIVATE_|fixture-secret|hello/);
    },
  );
});
