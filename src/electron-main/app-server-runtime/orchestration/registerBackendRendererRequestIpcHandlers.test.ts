import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../window-manager', () => ({ getMainWindow: () => null }));

import {
  LONG_RUNNING_RENDERER_REQUEST_TIMEOUT_MS,
  registerBackendRendererRequestIpcHandlers,
} from './registerBackendRendererRequestIpcHandlers';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

async function setup(channels: readonly string[]) {
  const handlers = new Map<string, Handler>();
  type InvokeOptions = {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
    readonly rendererSessionId?: string;
  };
  const invoke = vi.fn(async (_channel: string, _args: readonly unknown[], _options?: InvokeOptions) => 'ok');
  const sender = Object.assign(new EventEmitter(), { mainFrame: {} });
  const mainWindow = { isDestroyed: () => false, webContents: sender };
  const releaseRendererSession = vi.fn(async (_id: string) => undefined);
  await registerBackendRendererRequestIpcHandlers({
    gateway: { listChannels: async () => channels, invoke, releaseRendererSession },
    ipc: { handle: (channel, handler) => handlers.set(channel, handler as Handler) },
    readMainWindow: () => mainWindow as never,
  });
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, ...args);
  return { call, invoke, sender, releaseRendererSession };
}

describe('Renderer 业务请求转发的等待上限', () => {
  it('远程安装与数据清理放宽到 1 小时；其他 channel 沿用 RPC 默认值', async () => {
    const { call, invoke } = await setup(['plugins:installFromRemote', 'plugins:cleanup-data', 'plugins:list']);
    await call('plugins:installFromRemote', 'knowledge');
    await call('plugins:cleanup-data', 'knowledge');
    await call('plugins:list');
    expect(invoke.mock.calls.map(([channel, , options]) => [channel, options?.timeoutMs])).toEqual([
      ['plugins:installFromRemote', 3_600_000],
      ['plugins:cleanup-data', 3_600_000],
      ['plugins:list', undefined],
    ]);
    expect(LONG_RUNNING_RENDERER_REQUEST_TIMEOUT_MS['plugins:installFromRemote']).toBeGreaterThan(30_000);
  });

  it('放宽上限的 channel 仍在页面导航时取消等待', async () => {
    const { call, invoke, sender } = await setup(['plugins:installFromRemote']);
    let signal: AbortSignal | undefined;
    invoke.mockImplementationOnce(async (_channel, _args, options) => {
      signal = options?.signal;
      sender.emit('did-start-navigation');
      return 'ok';
    });
    await call('plugins:installFromRemote', 'knowledge');
    expect(signal?.aborted).toBe(true);
  });
});

const lifecycleEvents = ['did-start-navigation', 'render-process-gone', 'destroyed'];
const readListenerCounts = (sender: EventEmitter) => lifecycleEvents.map(event => sender.listenerCount(event));

describe('Renderer 业务请求的页面生命周期', () => {
  it('24 个并发请求共用一组监听，完成后不保留取消回调', async () => {
    const { call, invoke, sender, releaseRendererSession } = await setup(['plugins:list', 'plugins:cleanup-data']);
    await call('plugins:list');
    const baseline = readListenerCounts(sender);
    expect(baseline).toEqual([1, 1, 1]);
    invoke.mockClear();
    const completion = nextTurn('ok');
    invoke.mockReturnValue(completion);

    const requests = Array.from({ length: 24 }, (_, index) => (
      call(index % 2 === 0 ? 'plugins:list' : 'plugins:cleanup-data')
    ));
    expect(invoke).toHaveBeenCalledTimes(requests.length);
    expect(readListenerCounts(sender)).toEqual(baseline);

    expect(await Promise.all(requests)).toEqual(requests.map(() => 'ok'));
    expect(readListenerCounts(sender)).toEqual(baseline);
    sender.emit('destroyed');
    expect(readListenerCounts(sender)).toEqual([0, 0, 0]);
    expect(releaseRendererSession).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls.map(([, , options]) => options?.signal?.aborted)).toEqual(requests.map(() => false));
  });

  it.each(lifecycleEvents)('%s 取消所有在途请求，释放旧会话和 sender 监听', async event => {
    const { call, invoke, sender, releaseRendererSession } = await setup(['plugins:list']);
    invoke.mockImplementation(async (_channel, _args, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error('IPC 请求缺少取消信号');
      return new Promise<string>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const requests = Array.from({ length: 12 }, () => call('plugins:list'));
    const outcomes = Promise.allSettled(requests);
    const [, , options] = invoke.mock.calls[0];

    sender.emit(event, {}, 'http://localhost/next', false, true);

    expect(invoke.mock.calls.map(([, , options]) => options?.signal?.aborted)).toEqual(requests.map(() => true));
    expect((await outcomes).map(outcome => outcome.status)).toEqual(requests.map(() => 'rejected'));
    expect(readListenerCounts(sender)).toEqual([0, 0, 0]);
    expect(releaseRendererSession).toHaveBeenCalledExactlyOnceWith(options?.rendererSessionId);
  });

  it('页内导航取消当前请求，后续请求继续使用同一主文档会话', async () => {
    const { call, invoke, sender, releaseRendererSession } = await setup(['plugins:list']);
    invoke.mockImplementationOnce(async () => {
      sender.emit('did-start-navigation', {}, 'http://localhost/#hash', true, true);
      return 'ok';
    });

    await call('plugins:list');
    await call('plugins:list');

    const [first, second] = invoke.mock.calls.map(([, , options]) => options);
    expect(first?.signal?.aborted).toBe(true);
    expect(second?.signal?.aborted).toBe(false);
    expect(second?.rendererSessionId).toBe(first?.rendererSessionId);
    expect(readListenerCounts(sender)).toEqual([1, 1, 1]);
    expect(releaseRendererSession).not.toHaveBeenCalled();
  });
});
