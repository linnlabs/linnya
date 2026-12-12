import { createServer, type Server } from 'node:http';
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
  });
}

async function discover(serviceUrl: string): Promise<Response> {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/ollama', ollamaRouter);
  const baseUrl = await listen(createServer(app));
  return fetch(`${baseUrl}/api/v1/ollama/tags`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_url: serviceUrl }),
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const ollama = createServer();
  const serviceUrl = await listen(ollama);
  await close(ollama);
  const response = await discover(serviceUrl);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    detail: 'Connection refused. Please ensure Ollama is running.',
  });
});
