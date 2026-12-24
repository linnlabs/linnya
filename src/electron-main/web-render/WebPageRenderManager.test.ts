import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  WebPageRenderParams,
  WebPageRenderResult,
} from '../../tools/web/webread/definitions/webPageRenderer';
import type {
  WebPageRenderMainFrameResponse,
  WebPageRenderResponseDecision,
  WebPageRenderRuntime,
  WebPageRenderSession,
  WebPageRenderWindow,
} from './definitions/webPageRenderRuntime';
import { WebPageRenderManager } from './WebPageRenderManager';
import { electronWebPageRenderRuntime } from './electronWebPageRenderRuntime';

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: (value) => resolvePromise?.(value) };
}

function rendered(html: string, finalUrl: string): WebPageRenderResult {
  return { html, finalUrl, mainResponse: { status: 200, headers: {} } };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

class ControlledWorker {
  readonly calls: WebPageRenderParams[] = [];
  readonly pending: Array<ReturnType<typeof deferred<WebPageRenderResult>>> = [];
  disposeCount = 0;

  render(params: WebPageRenderParams): Promise<WebPageRenderResult> {
    this.calls.push(params);
    const result = deferred<WebPageRenderResult>();
    this.pending.push(result);
    return result.promise;
  }

  async dispose(): Promise<void> {
    this.disposeCount += 1;
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('WebPageRenderManager', () => {
  describe('默认 worker 按需加载', () => {
    afterEach(() => {
      vi.doUnmock('./WebPageRenderWorker');
    });

    it('已取消或已退出的请求直接拒绝，不加载渲染实现', async () => {
      const loaded = vi.fn();
      vi.doMock(import('./WebPageRenderWorker'), async importOriginal => {
        loaded();
        return importOriginal();
      });
      const manager = new WebPageRenderManager();
      const url = 'https://example.com/';
      await expect(manager.render({ url, signal: AbortSignal.abort() })).rejects.toMatchObject({ kind: 'aborted' });
      await manager.dispose();
      await expect(manager.render({ url })).rejects.toMatchObject({ kind: 'unavailable' });
      expect(loaded).not.toHaveBeenCalled();
    });

    it('加载期间退出先拒绝排队请求，加载完成后不再创建 session 或 worker', async () => {
      const started = deferred<void>();
      const resume = deferred<void>();
      vi.doMock(import('./WebPageRenderWorker'), async importOriginal => {
        started.resolve();
        await resume.promise;
        return importOriginal();
      });
      const runtime: WebPageRenderRuntime = { createSession: vi.fn(), createWindow: vi.fn() };
      const manager = new WebPageRenderManager({ runtime });
      const first = manager.render({ url: 'https://example.com/first' });
      await started.promise;
      const queued = manager.render({ url: 'https://example.com/queued' });
      await manager.dispose();
      await expect(queued).rejects.toMatchObject({ kind: 'unavailable' });
      resume.resolve();
      await expect(first).rejects.toMatchObject({ kind: 'unavailable' });
      expect(runtime.createSession).not.toHaveBeenCalled();
      expect(runtime.createWindow).not.toHaveBeenCalled();
    });
  });

  it('创建 worker 失败也归还槽位并唤醒队首', async () => {
    const worker = new ControlledWorker();
    const failure = new Error('创建渲染窗口失败');
    const createWorker = vi.fn(() => worker).mockImplementationOnce(() => { throw failure; });
    const manager = new WebPageRenderManager({ createWorker });
    const first = manager.render({ url: 'https://example.com/first' });
    const next = manager.render({ url: 'https://example.com/next' });
    await expect(first).rejects.toBe(failure);
    await vi.waitFor(() => expect(worker.calls).toEqual([{ url: 'https://example.com/next' }]));
    worker.pending[0]?.resolve(rendered('next', 'https://example.com/next'));
    await expect(next).resolves.toMatchObject({ html: 'next' });
    await manager.dispose();
  });

  it('默认单并发：第二个任务等待首个任务释放同一 worker', async () => {
    const worker = new ControlledWorker();
    const manager = new WebPageRenderManager({ createWorker: () => worker });
    const first = manager.render({ url: 'https://example.com/one' });
    const second = manager.render({ url: 'https://example.com/two' });

    await vi.waitFor(() => expect(worker.calls).toHaveLength(1));
    worker.pending[0]?.resolve(rendered('one', 'https://example.com/one'));
    await first;
    await vi.waitFor(() => expect(worker.calls).toHaveLength(2));
    worker.pending[1]?.resolve(rendered('two', 'https://example.com/two'));
    await second;
    await manager.dispose();
  });

  it('排队中的任务取消后不占用 worker', async () => {
    const worker = new ControlledWorker();
    const manager = new WebPageRenderManager({ createWorker: () => worker });
    const first = manager.render({ url: 'https://example.com/one' });
    const controller = new AbortController();
    const queued = manager.render({ url: 'https://example.com/two', signal: controller.signal });
    controller.abort();

    await expect(queued).rejects.toEqual(expect.objectContaining({ kind: 'aborted' }));
    worker.pending[0]?.resolve(rendered('one', 'https://example.com/one'));
    await first;
    expect(worker.calls).toHaveLength(1);
    await manager.dispose();
  });

  it('idle 到期回收隐藏 worker，下一任务按需重建', async () => {
    vi.useFakeTimers();
    const workers: ControlledWorker[] = [];
    const manager = new WebPageRenderManager({
      idleTimeoutMs: 100,
      createWorker: () => {
        const worker = new ControlledWorker();
        workers.push(worker);
        return worker;
      },
    });
    const first = manager.render({ url: 'https://example.com/one' });
    await flushMicrotasks();
    expect(workers[0]?.pending).toHaveLength(1);
    workers[0]?.pending[0]?.resolve(rendered('one', 'https://example.com/one'));
    await first;
    await vi.advanceTimersByTimeAsync(100);
    expect(workers[0]?.disposeCount).toBe(1);

    const second = manager.render({ url: 'https://example.com/two' });
    await flushMicrotasks();
    expect(workers).toHaveLength(2);
    expect(workers[1]?.pending).toHaveLength(1);
    workers[1]?.pending[0]?.resolve(rendered('two', 'https://example.com/two'));
    await second;
    await manager.dispose();
  });

  it('闲置清理完成后直接交给最早未取消的读取', async () => {
    vi.useFakeTimers();
    const cleaned = deferred<void>();
    const worker = new ControlledWorker();
    const manager = new WebPageRenderManager({ idleTimeoutMs: 100, createWorker: () => worker });
    vi.spyOn(worker, 'dispose').mockReturnValueOnce(cleaned.promise);
    const first = manager.render({ url: 'https://example.com/first' });
    await flushMicrotasks();
    worker.pending[0]?.resolve(rendered('first', 'https://example.com/first'));
    await first;
    await vi.advanceTimersByTimeAsync(100);
    const controller = new AbortController();
    const cancelled = manager.render({ url: 'https://example.com/a', signal: controller.signal });
    const next = manager.render({ url: 'https://example.com/b' });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ kind: 'aborted' });
    expect(worker.calls).toHaveLength(1);
    cleaned.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.calls.map(call => call.url)).toEqual(['https://example.com/first', 'https://example.com/b']);
    worker.pending[1]?.resolve(rendered('b', 'https://example.com/b'));
    await next;
    await manager.dispose();
  });

  it('按槽位分配固定 partition（slot-0 / slot-1），空闲回收重建仍复用同一槽位 partition', async () => {
    vi.useFakeTimers();
    const assignedPartitions: string[] = [];
    const workers: ControlledWorker[] = [];
    const manager = new WebPageRenderManager({
      maxConcurrency: 2,
      idleTimeoutMs: 100,
      createWorker: ({ partition }) => {
        assignedPartitions.push(partition);
        const worker = new ControlledWorker();
        workers.push(worker);
        return worker;
      },
    });

    const p1 = manager.render({ url: 'https://example.com/a' });
    const p2 = manager.render({ url: 'https://example.com/b' });
    await flushMicrotasks();
    expect(assignedPartitions).toEqual(['web-render:slot-0', 'web-render:slot-1']);
    workers[0]?.pending[0]?.resolve(rendered('a', 'https://example.com/a'));
    workers[1]?.pending[0]?.resolve(rendered('b', 'https://example.com/b'));
    await Promise.all([p1, p2]);

    await vi.advanceTimersByTimeAsync(100);
    expect(workers[0]?.disposeCount).toBe(1);
    expect(workers[1]?.disposeCount).toBe(1);

    const p3 = manager.render({ url: 'https://example.com/c' });
    await flushMicrotasks();
    expect(assignedPartitions).toEqual(['web-render:slot-0', 'web-render:slot-1', 'web-render:slot-0']);
    workers[2]?.pending[0]?.resolve(rendered('c', 'https://example.com/c'));
    await p3;
    await manager.dispose();
  });

  it('多轮 idle 销毁与重建后只创建一次槽位 session、安全守卫始终在位、空闲期拒绝未知主响应', async () => {
    const partitions: string[] = [];
    let guardsInstalled = 0;
    let guardsRemoved = 0;
    let clearCount = 0;
    let responseObserver: ((response: WebPageRenderMainFrameResponse) => WebPageRenderResponseDecision) | undefined;

    const session: WebPageRenderSession = {
      clearStorageData: async () => {
        clearCount += 1;
      },
      installSecurityGuards: () => {
        guardsInstalled += 1;
        return () => {
          guardsRemoved += 1;
        };
      },
      observeMainFrameResponses: (listener) => {
        responseObserver = listener;
        return () => {
          responseObserver = undefined;
        };
      },
      observeSubresources: () => () => undefined,
    };

    const runtime: WebPageRenderRuntime = {
      createSession: (partition) => {
        partitions.push(partition);
        return session;
      },
      createWindow: () => {
        let currentUrl = '';
        let destroyed = false;
        const win: WebPageRenderWindow = {
          loadURL: async (url) => {
            currentUrl = url;
            const decision = responseObserver?.({
              url,
              statusCode: 200,
              headers: { get: () => undefined },
            }) ?? 'cancel';
            if (decision !== 'continue') throw new Error('Main response unexpectedly cancelled');
          },
          executeJavaScript: async () => '<html><body>ok</body></html>',
          getURL: () => currentUrl,
          isDestroyed: () => destroyed,
          destroy: () => {
            destroyed = true;
          },
          installNavigationGuards: () => () => undefined,
          onClosed: () => () => undefined,
          onRenderProcessGone: () => () => undefined,
          onUnresponsive: () => () => undefined,
          onDomReady: () => () => undefined,
        };
        return win;
      },
    };

    // 从默认工厂观察真实 session 分配，让同一断言也可回放尚无 runtime 注入参数的旧版。
    const createSession = vi.spyOn(electronWebPageRenderRuntime, 'createSession').mockImplementation(runtime.createSession);
    const createWindow = vi.spyOn(electronWebPageRenderRuntime, 'createWindow').mockImplementation(runtime.createWindow);
    const manager = new WebPageRenderManager({ maxConcurrency: 1, idleTimeoutMs: 30 });
    const idleStates = [];
    try {
      for (let cycle = 0; cycle < 3; cycle += 1) {
        const res = await manager.render({ url: `https://example.com/cycle-${cycle}` });
        expect(res.mainResponse.status).toBe(200);
        await new Promise((resolve) => setTimeout(resolve, 60));
        idleStates.push({
          guardsInstalled, guardsRemoved,
          decision: responseObserver?.({
            url: 'https://example.com/idle-unexpected', statusCode: 200,
            headers: { get: () => undefined },
          }),
        });
      }
      expect(partitions).toEqual(['web-render:slot-0']);
      for (const idle of idleStates) {
        expect(idle).toEqual({ guardsInstalled: 1, guardsRemoved: 0, decision: 'cancel' });
      }
      // 每轮 render 开头清理 + 每轮 idle 销毁清理，至少 6 次。
      expect(clearCount).toBeGreaterThanOrEqual(6);
    } finally {
      await manager.dispose();
      createWindow.mockRestore();
      createSession.mockRestore();
    }
    expect(guardsRemoved).toBe(1);
  });
});
