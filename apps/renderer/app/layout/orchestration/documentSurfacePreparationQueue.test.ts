// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getRendererPerfCollector,
  resetRendererPerfCollectorForTest,
  setPerfObservabilityEnabledOverrideForTest,
} from '@/shared/observability';
import {
  DEFAULT_SURFACE_PREPARATION_CONCURRENCY,
  createDocumentSurfacePreparationQueue,
  type SurfacePreparationTarget,
} from './documentSurfacePreparationQueue';

interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function createDeferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createIdleHarness() {
  const callbacks: Array<() => void> = [];
  return {
    scheduleIdle(callback: () => void): () => void {
      callbacks.push(callback);
      return () => {
        const index = callbacks.indexOf(callback);
        if (index >= 0) callbacks.splice(index, 1);
      };
    },
    pendingCount(): number {
      return callbacks.length;
    },
    flushNext(): void {
      const next = callbacks.shift();
      next?.();
    },
  };
}

function createTarget(
  nodeType: string,
  activeDocumentType = nodeType,
  pluginId = nodeType === 'document' ? 'platform' : nodeType,
): SurfacePreparationTarget {
  return {
    pluginId,
    nodeType,
    activeDocumentType,
    prepareSurface: async () => undefined,
  };
}

afterEach(() => {
  setPerfObservabilityEnabledOverrideForTest(null);
  resetRendererPerfCollectorForTest();
});

describe('DocumentSurfacePreparationQueue', () => {
  it('默认并发上限为 1：多个可见文档类型按空闲帧串行准备，不并发抢占', async () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    expect(DEFAULT_SURFACE_PREPARATION_CONCURRENCY).toBe(1);

    const idle = createIdleHarness();
    const docDeferred = createDeferred();
    const canvasDeferred = createDeferred();
    const slidesDeferred = createDeferred();
    const deferredByType = new Map<string, Deferred>([
      ['document', docDeferred],
      ['canvas', canvasDeferred],
      ['slides', slidesDeferred],
    ]);

    const started: string[] = [];
    let currentRunning = 0;
    let peakRunning = 0;
    let now = 100;

    const queue = createDocumentSurfacePreparationQueue({
      scheduleIdle: idle.scheduleIdle,
      nowMs: () => now,
      runPrepare: async (target) => {
        started.push(target.nodeType);
        currentRunning += 1;
        peakRunning = Math.max(peakRunning, currentRunning);
        try {
          await deferredByType.get(target.nodeType)?.promise;
        } finally {
          currentRunning -= 1;
        }
      },
    });

    const doc = createTarget('document', 'editor', 'platform');
    const canvas = createTarget('canvas', 'canvas', 'canvas');
    const slides = createTarget('slides', 'slides', 'slides');

    queue.syncTargets([doc, canvas, slides]);
    // 只挂一个空闲回调，等待第一次空闲启动第 1 个任务。
    expect(idle.pendingCount()).toBe(1);
    expect(queue.readStats().queuedCount).toBe(3);

    now = 120;
    idle.flushNext();
    expect(started).toEqual(['document']);
    expect(queue.readStats().activeCount).toBe(1);
    expect(idle.pendingCount()).toBe(0);

    // 第 1 个任务仍在执行时，即使重新同步也不会并行启动第 2 个任务。
    queue.syncTargets([doc, canvas, slides]);
    expect(started).toEqual(['document']);
    expect(peakRunning).toBe(1);

    // 在 canvas 尚未准备完成时打开 canvas，记录 in-flight；打开已完成前的 document 也是 in-flight。
    expect(queue.recordDocumentOpen(canvas)).toBe('in-flight');

    // 完成第 1 个任务后，排队等待下一次空闲帧再启动第 2 个任务。
    now = 145;
    docDeferred.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(queue.readStats().completedCount).toBe(1);
    expect(queue.readStats().activeCount).toBe(0);
    expect(idle.pendingCount()).toBe(1);
    expect(started).toEqual(['document']);

    // 已完成类型打开记为 hit。
    expect(queue.recordDocumentOpen(doc)).toBe('hit');

    now = 180;
    idle.flushNext();
    expect(started).toEqual(['document', 'canvas']);
    now = 210;
    canvasDeferred.resolve();
    await Promise.resolve();
    await Promise.resolve();

    now = 230;
    idle.flushNext();
    expect(started).toEqual(['document', 'canvas', 'slides']);
    now = 260;
    slidesDeferred.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const stats = queue.readStats();
    expect(stats.maxActiveObserved).toBe(1);
    expect(stats.completedCount).toBe(3);
    expect(stats.hitCount).toBe(1);
    expect(stats.inFlightOpenCount).toBe(1);
    expect(stats.hitRate).toBe(0.5);

    const perfSamples = getRendererPerfCollector().getSamples({ owner: 'surface-prep', kind: 'surface-prep' });
    expect(perfSamples.map(sample => sample.step)).toEqual([
      'prepare.document',
      'prepare.canvas',
      'prepare.slides',
    ]);
    expect(perfSamples[0]?.details).toMatchObject({
      status: 'completed',
      queueWaitMs: 20,
      maxConcurrency: 1,
    });
  });

  it('离开项目或停用时中止排队中/运行中/已完成准备，回到项目可重新准备', async () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    const idle = createIdleHarness();
    const signals: Array<{ nodeType: string; signal: AbortSignal }> = [];
    const canvasFirst = createDeferred();

    const queue = createDocumentSurfacePreparationQueue({
      scheduleIdle: idle.scheduleIdle,
      runPrepare: async (target, signal) => {
        signals.push({ nodeType: target.nodeType, signal });
        if (target.nodeType === 'canvas' && signals.filter(item => item.nodeType === 'canvas').length === 1) {
          await canvasFirst.promise;
        }
      },
    });

    const canvas = createTarget('canvas');
    const slides = createTarget('slides');

    queue.syncTargets([canvas, slides]);
    idle.flushNext();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.signal.aborted).toBe(false);

    // 切走项目：运行中的 canvas 和排队中的 slides 同时被中止并移出跟踪。
    queue.syncTargets([]);
    expect(signals[0]?.signal.aborted).toBe(true);
    expect(queue.readStats().cancelledCount).toBe(2);
    expect(idle.pendingCount()).toBe(0);

    // 切走后打开未准备类型记为 miss。
    expect(queue.recordDocumentOpen(slides)).toBe('miss');

    canvasFirst.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // 回到包含 canvas 的项目，重新进入准备并成功完成。
    queue.syncTargets([canvas]);
    idle.flushNext();
    await Promise.resolve();
    await Promise.resolve();
    expect(signals).toHaveLength(2);
    expect(signals[1]?.signal.aborted).toBe(false);
    expect(queue.readStats().completedCount).toBe(1);

    // 已完成类型离开项目时同样 abort 信号，通知插件释放未使用的停放资源。
    queue.syncTargets([]);
    expect(signals[1]?.signal.aborted).toBe(true);
  });

  it('单个准备失败不阻断后续队列，并上报失败样本', async () => {
    setPerfObservabilityEnabledOverrideForTest(true);
    const idle = createIdleHarness();
    const onPrepareError = vi.fn();
    const failure = new Error('prepare failed');
    const started: string[] = [];

    const queue = createDocumentSurfacePreparationQueue({
      scheduleIdle: idle.scheduleIdle,
      onPrepareError,
      runPrepare: async (target) => {
        started.push(target.nodeType);
        if (target.nodeType === 'canvas') throw failure;
      },
    });

    const canvas = createTarget('canvas');
    const slides = createTarget('slides');

    queue.syncTargets([canvas, slides]);
    idle.flushNext();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onPrepareError).toHaveBeenCalledWith(canvas, failure);
    expect(queue.readStats().failedCount).toBe(1);

    // 下一空闲帧继续准备队列中的 slides。
    idle.flushNext();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['canvas', 'slides']);
    expect(queue.readStats().completedCount).toBe(1);

    const failedSample = getRendererPerfCollector().getSamples({
      owner: 'surface-prep',
      step: 'prepare.canvas',
    })[0];
    expect(failedSample?.details).toMatchObject({ status: 'failed' });
  });
});
