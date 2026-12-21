import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('aiService common local API session', () => {
  let originalWindow;
  let originalFetch;

  beforeEach(() => {
    vi.resetModules();
    originalWindow = globalThis.window;
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('本机请求拒绝外部目标，不发送令牌也不触发会话刷新', async () => {
    const invoke = vi.fn().mockResolvedValue({ port: 3101, token: 'local-token' });
    globalThis.window = { electronAPI: { invoke } };
    globalThis.fetch = vi.fn();
    const { apiFetch } = await import('./common.js');

    await expect(apiFetch('https://example.org/api')).rejects.toThrow('local address');
    await expect(apiFetch(new URL('https://localhost.example.org/api'), { longStream: true }))
      .rejects.toThrow('local address');
    await expect(apiFetch(new Request('https://notlocalhost.example.org/'))).rejects.toThrow('local address');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('已有回环子域的长流仍使用当前会话的端口和令牌', async () => {
    globalThis.window = { electronAPI: { invoke: async () => ({ port: 3101, token: 'local-token' }) } };
    const network = vi.fn().mockResolvedValue(new Response());
    globalThis.fetch = network;
    const { apiFetch } = await import('./common.js');
    await apiFetch('http://stream-old.localhost:3100/api/v1/conversation/next', { longStream: true });
    const [target, init] = network.mock.calls[0];
    expect(new URL(target).hostname).toMatch(/^[^.]+\.localhost$/);
    expect(new URL(target).port).toBe('3101');
    expect(new Headers(init.headers).get('X-API-Token')).toBe('local-token');
  });

  it('401 后刷新本地 API 会话，并用同一份端口/token 快照重试一次', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ port: 3101, token: 'old-token' })
      .mockResolvedValueOnce({ port: 3102, token: 'new-token' });

    globalThis.window = {
      electronAPI: {
        onApiPortSet: vi.fn(),
        invoke,
      },
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    globalThis.fetch = fetchMock;

    const { apiFetch } = await import('./common.js');
    const response = await apiFetch('http://127.0.0.1:3101/api/v1/conversation/list');

    expect(response.status).toBe(200);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:3101/api/v1/conversation/list');
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('X-API-Token')).toBe('old-token');
    expect(fetchMock.mock.calls[1][0]).toBe('http://127.0.0.1:3102/api/v1/conversation/list');
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('X-API-Token')).toBe('new-token');
  });

  it('非 401 错误响应不会被刷新重试掩盖', async () => {
    const invoke = vi.fn().mockResolvedValue({ port: 3101, token: 'valid-token' });

    globalThis.window = {
      electronAPI: {
        onApiPortSet: vi.fn(),
        invoke,
      },
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'server_error' }), { status: 500 }));
    globalThis.fetch = fetchMock;

    const { apiFetch } = await import('./common.js');
    const response = await apiFetch('http://127.0.0.1:3101/api/v1/conversation/list');

    expect(response.status).toBe(500);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['application/json', '{"detail":"Local service unavailable"}', 'Local service unavailable'],
    ['text/plain', 'Local API unavailable', 'Local API unavailable'],
    ['text/plain', '', undefined],
  ])('Ollama 发现保留 HTTP 状态，只读取一次错误正文（%s，%s）', async (contentType, body, detail) => {
    globalThis.window = {
      electronAPI: { invoke: vi.fn().mockResolvedValue({ port: 3101, token: 'valid-token' }) },
    };
    const response = new Response(body, { status: 503, headers: { 'content-type': contentType } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fetch = vi.fn().mockResolvedValue(response);

    const { fetchOllamaModels } = await import('./ollamaService.js');
    const target = 'http://127.0.0.1:11434';
    await expect(fetchOllamaModels(target)).rejects.toMatchObject({
      code: 'STATUS_FAILED', statusCode: 503, target, detail,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('旧端口断连时，如果主进程会话已变化，会切到新端口重试一次', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ port: 3101, token: 'old-token' })
      .mockResolvedValueOnce({ port: 3102, token: 'new-token' });

    globalThis.window = {
      electronAPI: {
        onApiPortSet: vi.fn(),
        invoke,
      },
    };

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    globalThis.fetch = fetchMock;

    const { apiFetch } = await import('./common.js');
    const response = await apiFetch('http://127.0.0.1:3101/api/v1/models');

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('http://127.0.0.1:3102/api/v1/models');
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('X-API-Token')).toBe('new-token');
  });

  it.each([
    ['401 刷新令牌', 3101, async () => new Response(null, { status: 401 })],
    ['实例重启换端口', 3102, async () => { throw new TypeError('fetch failed'); }],
  ])('%s 后长流仍使用独立主机，普通请求使用最新会话', async (_, port, firstAttempt) => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ port: 3101, token: 'old-token' })
      .mockResolvedValue({ port, token: 'new-token' });
    globalThis.window = { electronAPI: { invoke } };
    const fetchMock = vi.fn().mockImplementationOnce(firstAttempt).mockResolvedValue(new Response());
    globalThis.fetch = fetchMock;

    const { apiFetch, getApiBaseUrl } = await import('./common.js');
    const base = await getApiBaseUrl();
    const path = '/api/v1/conversation/runs/run-1/continue';
    const response = await apiFetch(`${base}${path}`, { method: 'POST', longStream: true });
    expect(response.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [input] of fetchMock.mock.calls) {
      expect(new URL(input).hostname).toMatch(/^[^.]+\.localhost$/);
      expect(new URL(input).pathname).toBe(path);
    }
    const [firstUrl, firstInit] = fetchMock.mock.calls[0];
    expect(new URL(firstUrl).port).toBe('3101');
    expect(new Headers(firstInit.headers).get('X-API-Token')).toBe('old-token');
    const [retryUrl, retryInit] = fetchMock.mock.calls[1];
    expect(new URL(retryUrl).port).toBe(String(port));
    expect(new Headers(retryInit.headers).get('X-API-Token')).toBe('new-token');
    await apiFetch('/api/v1/conversation/activity');
    expect(fetchMock.mock.calls[2][0]).toBe(`http://127.0.0.1:${port}/api/v1/conversation/activity`);
  });
});
