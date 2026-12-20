import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  createAiSdkInferenceCapability,
  createAiSdkLanguageModelRegistry,
  type AiSdkInferenceCapabilityInvocation,
  type AiSdkLanguageDiagnostic,
} from '@linnlabs/linnkit-provider-ai-sdk';
import {
  collectProviderSurfaceEvents,
  providerSurfaceInvocation,
  providerSurfaceRoute,
  type ProviderSurfaceConformanceRoute,
} from '../fixtures/providerSurfaceCodecFixture';
import { startProviderStreamServer } from '../fixtures/providerStreamServer';

const compatible = providerSurfaceRoute('ai-sdk:openai-compatible', 'openai_chat_completions', 'bearer');
const deepseek = providerSurfaceRoute('ai-sdk:deepseek', 'openai_chat_completions', 'bearer');
const chat = providerSurfaceRoute('ai-sdk:openai-chat', 'openai_chat_completions', 'bearer');
const responses = providerSurfaceRoute('ai-sdk:openai-responses', 'openai_responses', 'bearer');
const anthropic = providerSurfaceRoute('ai-sdk:anthropic-messages', 'anthropic_messages', 'api_key');

function multiImage(route: ProviderSurfaceConformanceRoute, seed: number, splitHistory = false): AiSdkInferenceCapabilityInvocation {
  const initial = providerSurfaceInvocation(route);
  // 原生对照使用 SDK 会过滤尾部空块的多段路径，验证单段文字优化保持相同的整份线上字节。
  const tail = splitHistory ? [{ type: 'text', text: '' }] as const : [];
  const buffer = new Uint8Array(960 * 1024 + 4);
  const bytes = buffer.subarray(3, 896 * 1024 + 4);
  // 跨越多个完整编码块并保留非整块尾部，交换两个块也必须能被正文校验发现。
  for (let i = 0; i < bytes.length; i++) bytes[i] = (seed + i) % 251;
  const toolBytes = buffer.subarray(896 * 1024 + 4).fill(seed + 1);
  // 并发覆盖短正文和超过 1 MiB 的长正文，两种封存路径都必须与原生 SDK 的字节一致。
  const repetitions = seed === 1 ? 3000 : 50_000;
  const image = { type: 'image', media_type: 'image/png', bytes } as const;
  return {
    ...initial,
    route: { ...route, headers: { 'x-device-id': `image-${seed}` } },
    request: {
      ...initial.request,
      messages: [
        { role: 'user', content: [{ type: 'text', text: '  先检查这组图片。\n' }, ...tail] },
        { role: 'assistant', parts: [{ type: 'text', text: '请提供图片。' }, ...tail] },
        { role: 'user', content: [image, { type: 'text', text: '比较图片😀"\\\n\ud800'.repeat(repetitions) }, image] },
        { role: 'assistant', parts: [{ type: 'tool_call', call: {
          id: 'read', name: 'read_file', arguments: { name: '中文.png' },
        } }] },
        { role: 'tool', tool_call_id: 'read', content: [
          { type: 'text', text: '第三张' }, { ...image, bytes: toolBytes },
        ] },
      ],
      invocation: { trace_id: `case-${seed}`, attempt_id: `image-${seed}` },
    },
  };
}

describe('大图传输', () => {
  it.each([
    { route: { ...compatible, tool_result_image: true as const }, kind: 'multipart' },
    { route: compatible, kind: 'text' },
    { route: chat, kind: 'text' },
    { route: responses, kind: 'native' },
    { route: deepseek, kind: 'native' },
    { route: anthropic, kind: 'native' },
  ])('$route.capability_id ($kind) 并发多图与 SDK 原生正文逐字节相同，代理能重读，拒绝只产生一次脱敏失败', async ({ route }) => {
    const diagnostics: AiSdkLanguageDiagnostic[] = [];
    const calls: string[] = [];
    const binaryRequests: string[] = [];
    const registry = createAiSdkLanguageModelRegistry(async (input, init) => {
      const request = new Request(input, init);
      const body = await request.clone().arrayBuffer();
      const digest = createHash('sha256').update(new Uint8Array(body)).digest('hex');
      if (init?.body instanceof Blob) {
        binaryRequests.push(request.headers.get('x-device-id') ?? '');
        // 模拟代理预读后中止，再从同一个请求体重新发送。
        const reader = init.body.stream().getReader();
        const first = await reader.read();
        expect(first.value?.byteLength).toBeLessThan(init.body.size);
        await reader.cancel();
        const replay = await new Request(input, init).arrayBuffer();
        expect(replay.byteLength).toBe(init.body.size);
        expect(createHash('sha256').update(new Uint8Array(replay)).digest('hex')).toBe(digest);
      }
      calls.push([request.url, request.headers.get('authorization') ?? request.headers.get('x-api-key'), request.headers.get('x-device-id'), digest].join('|'));
      return Response.json({ error: { message: 'invalid data:image/png;base64,QUJDREVGRw== Bearer fixture-secret' } }, { status: 503 });
    });
    const run = (native: boolean) => {
      const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
        language_models: native ? {
          ...registry,
          languageModel: input => registry.languageModel({ ...input, image_bytes: undefined }),
        } : registry,
        diagnostic_sink: { publish: event => diagnostics.push(event) },
      });
      return Promise.all([multiImage(route, 1, native), multiImage(route, 2, native), providerSurfaceInvocation(route)].map(
        invocation => collectProviderSurfaceEvents(capability.stream(invocation))
      ));
    };
    await run(true);
    expect(binaryRequests).toEqual([]);
    expect(new Set(calls).size).toBe(3);
    diagnostics.length = 0;
    const expected = calls.splice(0).sort();
    for (const events of await run(false)) {
      expect(events.at(-1)).toMatchObject({ type: 'failure', code: 'provider_http_503', retryable: true });
    }
    expect(binaryRequests.sort()).toEqual(['image-1', 'image-2']);
    expect(calls.sort()).toEqual(expected);
    expect(diagnostics.filter(event => event.type === 'failure_projected')).toHaveLength(3);
    expect(JSON.stringify(diagnostics)).not.toMatch(/fixture-secret|QUJDREVGRw|data:image|比较图片/);
  });

  it.each([compatible, deepseek, chat, responses, anthropic])(
    '$capability_id 307、308 从只读视图重发原始 SDK 正文，303 只发 GET',
    async route => {
      const invocation = multiImage(route, 2);
      const requests: { method?: string; length?: string; size: number; sha: string }[] = [];
      const server = createServer((req, res) => {
        const hash = createHash('sha256');
        let size = 0;
        req.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          size += chunk.length;
        });
        req.on('end', () => {
          requests.push({ method: req.method, length: req.headers['content-length'], size, sha: hash.digest('hex') });
          const redirect = [307, 308, 303][requests.length - 2];
          if (redirect) res.writeHead(redirect, { location: '/next' }).end();
          else res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":{"message":"offline"}}');
        });
      });
      onTestFinished(() => {
        server.close();
        server.closeAllConnections();
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('本机服务未获得端口');
      const registry = createAiSdkLanguageModelRegistry(undefined, { immutable_image_bytes: true });
      for (const native of [true, false]) {
        const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
          language_models: native ? {
            ...registry,
            languageModel: input => registry.languageModel({ ...input, image_bytes: undefined }),
          } : registry,
        });
        const events = await collectProviderSurfaceEvents(capability.stream({
          ...invocation,
          route: { ...invocation.route, base_url: `http://127.0.0.1:${address.port}` },
        }));
        expect(events.at(-1)).toMatchObject({ type: 'failure', code: 'provider_http_503' });
      }
      const [original] = requests;
      expect(original.size).toBeGreaterThan(1024 * 1024);
      expect(original.length).toBe(String(original.size));
      expect(original.method).toBe('POST');
      expect(requests.slice(1)).toEqual([
        original, original, original,
        { method: 'GET', length: undefined, size: 0, sha: createHash('sha256').digest('hex') },
      ]);
    },
  );

  it.each([compatible, deepseek])('$capability_id 首段后取消多图请求，服务端观察到断连', async route => {
    const server = await startProviderStreamServer(route.surface, 'open');
    onTestFinished(server.close);
    const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
      language_models: createAiSdkLanguageModelRegistry(undefined, { immutable_image_bytes: true }),
    });
    const caller = new AbortController();
    const invocation = multiImage(route, 3);
    const terminals = [];
    for await (const event of capability.stream({
      ...invocation,
      route: { ...invocation.route, base_url: server.route.base_url },
      request: { ...invocation.request, signal: caller.signal },
    })) {
      if (event.type === 'answer_delta') caller.abort();
      if (event.type === 'finish' || event.type === 'failure') terminals.push(event);
    }
    expect(terminals).toEqual([{ type: 'failure', kind: 'aborted', code: 'request_aborted', retryable: false }]);
    await expect.poll(server.disconnected, { timeout: 5000 }).toBe(true);
  });
});
