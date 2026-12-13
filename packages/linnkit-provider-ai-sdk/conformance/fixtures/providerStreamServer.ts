import { once } from 'node:events';
import { createServer } from 'node:http';
import { chatCompletionChunk, providerSurfaceRoute } from './providerSurfaceCodecFixture';

const model = 'fixture-model';
const ollama = { model, created_at: '2026-09-04T00:00:00.000Z' };
const protocols = {
  ollama_chat: {
    route: providerSurfaceRoute('ai-sdk:ollama', 'ollama_chat', 'bearer'),
    contentType: 'application/x-ndjson',
    first: `${JSON.stringify({ ...ollama, message: { role: 'assistant', content: 'hello' }, done: false })}\n`,
    last: `${JSON.stringify({ ...ollama, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' })}\n`,
  },
  openai_chat_completions: {
    route: providerSurfaceRoute('ai-sdk:openai-compatible', 'openai_chat_completions', 'bearer'),
    contentType: 'text/event-stream',
    first: `data: ${JSON.stringify(chatCompletionChunk({ model, delta: { content: 'hello' } }))}\n\n`,
    last: `data: ${JSON.stringify(chatCompletionChunk({ model, delta: {}, finishReason: 'stop' }))}\n\ndata: [DONE]\n\n`,
  },
};

/** 保持首段后的连接，供 SDK 和 Host 测试从服务端观察实际断连。 */
export async function startProviderStreamServer(
  surface: keyof typeof protocols,
  response: 'open' | 'finish' | 'failure',
) {
  const protocol = protocols[surface];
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
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('本地 HTTP 服务缺少端口');
  const route = { ...protocol.route, base_url: `http://127.0.0.1:${address.port}`, endpoint_model_id: model };
  return {
    route,
    disconnected: () => closed,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
