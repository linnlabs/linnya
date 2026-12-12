import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { Logger } from '@shared/logger';
import express from 'express';
import { afterEach, expect, it, vi } from 'vitest';

import ollamaRouter from './ollamaRouter';

const servers = new Set<Server>();

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.add(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('测试服务未绑定 TCP 地址');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  servers.delete(server);
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

async function discover(serviceUrl: string, signal?: AbortSignal): Promise<Response> {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/ollama', ollamaRouter);
  const baseUrl = await listen(createServer(app));
  return fetch(`${baseUrl}/api/v1/ollama/tags`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_url: serviceUrl }),
    signal,
  });
}

afterEach(async () => {
  await Promise.all([...servers].map(close));
  vi.restoreAllMocks();
});

it('从回环 Ollama 的 /api/tags 查询发现列表，并返回设置页使用的模型名', async () => {
  const requests: string[] = [];
  const ollama = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ models: [{ name: 'fixture:latest', size: 1024 }] }));
  });
  const response = await discover(await listen(ollama));

  expect(requests).toEqual(['GET /api/tags']);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ models: ['fixture:latest'] });
});

it('Ollama 服务未运行时返回明确的连接失败说明', async () => {
  const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  const ollama = createServer();
  const serviceUrl = await listen(ollama);
  await close(ollama);
  const response = await discover(serviceUrl);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    detail: 'Connection refused. Please ensure Ollama is running.',
  });
  expect(log).toHaveBeenCalledWith(expect.any(String), {
    name: 'TypeError',
    message: 'fetch failed',
    cause: expect.stringContaining('ECONNREFUSED'),
  });
});

it.each([
  { status: 403, streamed: false },
  { status: 503, streamed: true },
])('上游返回 $status 时只向客户端返回状态和固定说明，正文截断后留在服务端', async ({ status, streamed }) => {
  const log = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  const body = `upstream-only detail ${'x'.repeat(2048)} end-marker`;
  const ollama = createServer((_request, response) => {
    response.writeHead(status);
    // 503 夹具故意让正文保持打开，确认日志预览达到上限就结束读取。
    if (streamed) response.write(body);
    else response.end(body);
  });
  const response = await discover(await listen(ollama));

  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ detail: 'Failed to fetch models from Ollama.' });
  expect(log).toHaveBeenCalledWith(expect.any(String), { status, bodyPreview: body.slice(0, 1024) });
});

it.each(['{}', '{"models":[{"name":123}]}', 'not JSON'])('拒绝结构无效的模型列表 %s', async body => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  const ollama = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }).end(body);
  });
  const response = await discover(await listen(ollama));

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ detail: 'Ollama returned an invalid model list.' });
});

it('调用方取消时关闭尚未写完响应的 Ollama 请求', async () => {
  const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  const ollama = createServer();
  const upstreamClosed = new Promise<boolean>(resolve => {
    ollama.once('request', (_request, response) => {
      response.once('close', () => resolve(response.writableEnded));
      response.writeHead(200, { 'content-type': 'application/json' }).write('{"models":');
    });
  });
  const upstreamStarted = once(ollama, 'request');
  const controller = new AbortController();
  const serviceUrl = await listen(ollama);
  const cancelled = expect(discover(serviceUrl, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });

  await upstreamStarted;
  controller.abort();
  await cancelled;
  expect(await upstreamClosed).toBe(false);
  expect(log).not.toHaveBeenCalled();
});
