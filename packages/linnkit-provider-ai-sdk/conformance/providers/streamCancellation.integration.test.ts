import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  createAiSdkInferenceCapability,
  createAiSdkLanguageModelRegistry,
  type AiSdkLanguageDiagnostic,
} from '@linnlabs/linnkit-provider-ai-sdk';
import { chatCompletionChunk } from '../__test-helpers__/providerConformanceHarness';
import { providerSurfaceInvocation, providerSurfaceRoute } from '../fixtures/providerSurfaceCodecFixture';

const model = 'fixture-model';
const ollama = { model, created_at: '2026-09-04T00:00:00.000Z' };
const protocols = [
  {
    name: 'Ollama NDJSON',
    route: providerSurfaceRoute('ai-sdk:ollama', 'ollama_chat', 'bearer'),
    contentType: 'application/x-ndjson',
    first: `${JSON.stringify({ ...ollama, message: { role: 'assistant', content: 'hello' }, done: false })}\n`,
    last: `${JSON.stringify({ ...ollama, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' })}\n`,
  },
  {
    name: 'OpenAI compatible SSE',
    route: providerSurfaceRoute('ai-sdk:openai-compatible', 'openai_chat_completions', 'bearer'),
    contentType: 'text/event-stream',
    first: `data: ${JSON.stringify(chatCompletionChunk({ model, delta: { content: 'hello' } }))}\n\n`,
    last: `data: ${JSON.stringify(chatCompletionChunk({ model, delta: {}, finishReason: 'stop' }))}\n\ndata: [DONE]\n\n`,
  },
];

async function startStream(protocol: typeof protocols[number], response: 'open' | 'finish' | 'failure', signal?: AbortSignal) {
  let closed = false;
  const server = createServer((req, res) => {
    req.resume();
    // 请求体读完也会触发 req.close，只有响应未写完时的 res.close 能证明客户端断开。
    res.once('close', () => { closed = !res.writableFinished; });
    if (response === 'failure') {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid request' } }));
      return;
    }
    res.writeHead(200, { 'content-type': protocol.contentType });
    res.write(protocol.first);
    if (response === 'finish') res.end(protocol.last);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('本地 HTTP 服务缺少端口');
  const route = { ...protocol.route, base_url: `http://127.0.0.1:${address.port}`, endpoint_model_id: model };
  const invocation = providerSurfaceInvocation(route);
  let fetchSignal: AbortSignal | undefined;
  const diagnostics: AiSdkLanguageDiagnostic[] = [];
  const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
    language_models: createAiSdkLanguageModelRegistry((input, init) => {
      const request = new Request(input, init);
      fetchSignal = request.signal;
      return fetch(request);
    }),
    diagnostic_sink: { publish: event => diagnostics.push(event) },
  });
  return {
    events: capability.stream({ ...invocation, request: { ...invocation.request, signal } }),
    disconnected: () => closed,
    aborted: () => fetchSignal?.aborted,
    diagnostics,
  };
}

describe.each(protocols)('$name 请求生命周期', protocol => {
  it.each(['break', 'return', 'throw'])('首段后 %s 关闭未结束的响应', async exit => {
    const stream = await startStream(protocol, 'open');
    const consume = async () => {
      for await (const event of stream.events) {
        if (event.type !== 'answer_delta') continue;
        expect(event.text).toBe('hello');
        if (exit === 'return') return;
        if (exit === 'throw') throw new Error('消费方退出');
        break;
      }
    };
    if (exit === 'throw') await expect(consume()).rejects.toThrow('消费方退出');
    else await consume();
    await expect.poll(stream.disconnected).toBe(true);
    expect(stream.aborted()).toBe(true);
    expect(stream.diagnostics.at(-1)).toMatchObject({ type: 'attempt_observed', terminal_event_received: false });
  });

  it.each(['finish', 'failure'] as const)('收到 %s 立即退出不会追加取消', async terminal => {
    const stream = await startStream(protocol, terminal);
    for await (const event of stream.events) {
      if (event.type === 'finish' || event.type === 'failure') {
        expect(event.type).toBe(terminal);
        break;
      }
    }
    expect(stream.diagnostics.at(-1)).toMatchObject({ type: 'attempt_observed', terminal_event_type: terminal });
    expect(stream.aborted()).toBe(false);
  });

  it('用户显式取消关闭响应且只返回一次不可重试的取消终态', async () => {
    const caller = new AbortController();
    const stream = await startStream(protocol, 'open', caller.signal);
    const terminals = [];
    for await (const event of stream.events) {
      if (event.type === 'answer_delta') caller.abort();
      if (event.type === 'finish' || event.type === 'failure') terminals.push(event);
    }
    expect(terminals).toEqual([{ type: 'failure', kind: 'aborted', code: 'request_aborted', retryable: false }]);
    await expect.poll(stream.disconnected).toBe(true);
    expect(stream.aborted()).toBe(true);
  });
});
