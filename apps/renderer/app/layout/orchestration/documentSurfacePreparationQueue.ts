import {
  readPerfNowMs,
  recordPerfSample,
  startPerfSpan,
} from '@/shared/observability';

export const DEFAULT_SURFACE_PREPARATION_CONCURRENCY = 1;

export interface SurfacePreparationTarget {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly activeDocumentType: string;
  readonly prepareSurface: (signal: AbortSignal) => Promise<void>;
}

export type SurfacePreparationOpenOutcome = 'hit' | 'in-flight' | 'miss';

export interface SurfacePreparationStats {
  readonly maxConcurrency: number;
  readonly activeCount: number;
  readonly maxActiveObserved: number;
  readonly queuedCount: number;
  readonly startedCount: number;
  readonly completedCount: number;
  readonly cancelledCount: number;
  readonly failedCount: number;
  readonly hitCount: number;
  readonly inFlightOpenCount: number;
  readonly missCount: number;
  readonly hitRate: number | null;
}

export interface DocumentSurfacePreparationQueueOptions<T extends SurfacePreparationTarget> {
  readonly maxConcurrency?: number;
  readonly scheduleIdle: (callback: () => void) => () => void;
  readonly runPrepare: (target: T, signal: AbortSignal) => Promise<void>;
  readonly nowMs?: () => number;
  readonly onPrepareError?: (target: T, error: unknown) => void;
}

interface TrackedPreparation<T extends SurfacePreparationTarget> {
  readonly target: T;
  readonly controller: AbortController;
  readonly enqueuedAtMs: number;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
}

const SURFACE_PREP_OWNER = 'surface-prep' as const;

function normalizeStepToken(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return normalized || 'unknown';
}

/**
 * 文档表面空闲准备的限并发调度器（默认并发上限 1）。
 *
 * 规则：
 * - 前台交互优先：注册时已点选的页面直接准备，后台预热逐项等待空闲帧，不加超时。
 * - 保留项目与插件作用域留存生命周期：类型离开当前项目树或插件停用时立即中止其信号并移除记录，回到该项目后可重新准备。
 * - 统一观测：在开发/探针模式下向 `window.__LINNYA_PERF__` 记录准备耗时、排队等待与打开命中率；正式版零常驻采集。
 */
export function createDocumentSurfacePreparationQueue<T extends SurfacePreparationTarget>(
  options: DocumentSurfacePreparationQueueOptions<T>,
) {
  const maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? DEFAULT_SURFACE_PREPARATION_CONCURRENCY));
  const nowMs = options.nowMs ?? readPerfNowMs;

  const tracked = new Map<T, TrackedPreparation<T>>();
  const queue: TrackedPreparation<T>[] = [];
  const active = new Set<TrackedPreparation<T>>();
  let cancelPendingIdle: (() => void) | null = null;
  let disposed = false;

  let maxActiveObserved = 0;
  let startedCount = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let failedCount = 0;
  let hitCount = 0;
  let inFlightOpenCount = 0;
  let missCount = 0;

  function cancelIdleSchedule(): void {
    cancelPendingIdle?.();
    cancelPendingIdle = null;
  }

  function removeFromQueue(entry: TrackedPreparation<T>): void {
    const index = queue.indexOf(entry);
    if (index >= 0) queue.splice(index, 1);
  }

  function scheduleNextIdle(): void {
    if (disposed || cancelPendingIdle !== null) return;
    if (active.size >= maxConcurrency || queue.length === 0) return;

    cancelPendingIdle = options.scheduleIdle(() => {
      cancelPendingIdle = null;
      drainOne();
    });
  }

  function drainOne(): void {
    if (disposed) return;
    while (active.size < maxConcurrency && queue.length > 0) {
      const entry = queue.shift();
      if (!entry || entry.state !== 'queued' || entry.controller.signal.aborted) {
        continue;
      }
      startEntry(entry);
      // 每个准备任务单独等待下一次空闲帧，避免在同一空闲切片里连跑多个重型插件初始化。
      break;
    }
    if (active.size < maxConcurrency && queue.length > 0) {
      scheduleNextIdle();
    }
  }

  function startEntry(entry: TrackedPreparation<T>): void {
    entry.state = 'running';
    active.add(entry);
    startedCount += 1;
    if (active.size > maxActiveObserved) {
      maxActiveObserved = active.size;
    }

    const startedAtMs = nowMs();
    const queueWaitMs = Math.max(0, startedAtMs - entry.enqueuedAtMs);
    const stepName = `prepare.${normalizeStepToken(entry.target.nodeType)}`;
    const span = startPerfSpan(SURFACE_PREP_OWNER, stepName, {
      kind: 'surface-prep',
      details: {
        nodeType: entry.target.nodeType,
        pluginId: entry.target.pluginId,
        queueWaitMs,
        maxConcurrency,
      },
    });

    const finishEntry = (): void => {
      active.delete(entry);
      if (!disposed) {
        scheduleNextIdle();
      }
    };

    let preparationPromise: Promise<void>;
    try {
      preparationPromise = Promise.resolve(options.runPrepare(entry.target, entry.controller.signal));
    } catch (error) {
      preparationPromise = Promise.reject(error);
    }

    void preparationPromise.then(
      () => {
        try {
          if (entry.controller.signal.aborted || entry.state === 'cancelled') {
            span.cancel();
            return;
          }
          entry.state = 'completed';
          completedCount += 1;
          span.end({ status: 'completed' });
        } finally {
          finishEntry();
        }
      },
      (error: unknown) => {
        try {
          if (entry.controller.signal.aborted || entry.state === 'cancelled') {
            span.cancel();
            return;
          }
          entry.state = 'failed';
          failedCount += 1;
          span.end({ status: 'failed' });
          options.onPrepareError?.(entry.target, error);
        } finally {
          finishEntry();
        }
      },
    );
  }

  function syncTargets(desiredTargets: readonly T[], requestedNodeType?: string): void {
    if (disposed) return;
    const desiredSet = new Set(desiredTargets);

    for (const [target, entry] of Array.from(tracked.entries())) {
      if (desiredSet.has(target)) continue;
      const previousState = entry.state;
      entry.state = 'cancelled';
      removeFromQueue(entry);
      entry.controller.abort();
      tracked.delete(target);

      if (previousState === 'queued' || previousState === 'running') {
        cancelledCount += 1;
        recordPerfSample({
          owner: SURFACE_PREP_OWNER,
          step: `prepare.${normalizeStepToken(target.nodeType)}`,
          kind: 'surface-prep',
          timestampMs: nowMs(),
          details: {
            nodeType: target.nodeType,
            pluginId: target.pluginId,
            status: 'cancelled',
            stage: previousState,
            maxConcurrency,
          },
        });
      }
    }

    if (queue.length === 0) {
      cancelIdleSchedule();
    }

    for (const target of desiredTargets) {
      if (tracked.has(target)) continue;
      const entry: TrackedPreparation<T> = {
        target,
        controller: new AbortController(),
        enqueuedAtMs: nowMs(),
        state: 'queued',
      };
      tracked.set(target, entry);
      // 注册期间已点选的页面是前台需求，首批入队时直接占用空位，其他类型仍逐帧预热。
      if (target.nodeType === requestedNodeType && active.size < maxConcurrency) {
        startEntry(entry);
      } else {
        queue.push(entry);
      }
    }

    scheduleNextIdle();
  }

  /**
   * 在真实打开文档时记录表面准备命中率，只读观测不干预打开流程。
   */
  function recordDocumentOpen(target: Pick<T, 'pluginId' | 'nodeType' | 'activeDocumentType'>): SurfacePreparationOpenOutcome {
    let matched: TrackedPreparation<T> | undefined;
    for (const entry of tracked.values()) {
      if (
        entry.target.activeDocumentType === target.activeDocumentType
        && entry.target.nodeType === target.nodeType
      ) {
        matched = entry;
        break;
      }
    }

    let outcome: SurfacePreparationOpenOutcome;
    if (matched?.state === 'completed') {
      outcome = 'hit';
      hitCount += 1;
    } else if (matched?.state === 'queued' || matched?.state === 'running') {
      outcome = 'in-flight';
      inFlightOpenCount += 1;
    } else {
      outcome = 'miss';
      missCount += 1;
    }

    const totalOpens = hitCount + inFlightOpenCount + missCount;
    const hitRate = totalOpens > 0 ? hitCount / totalOpens : 0;
    recordPerfSample({
      owner: SURFACE_PREP_OWNER,
      step: 'open-hit-check',
      kind: 'surface-prep-hit-rate',
      timestampMs: nowMs(),
      details: {
        nodeType: target.nodeType,
        activeDocumentType: target.activeDocumentType,
        pluginId: target.pluginId,
        outcome,
        hitCount,
        inFlightOpenCount,
        missCount,
        totalOpens,
        hitRate,
      },
    });
    return outcome;
  }

  function readStats(): SurfacePreparationStats {
    const totalOpens = hitCount + inFlightOpenCount + missCount;
    return {
      maxConcurrency,
      activeCount: active.size,
      maxActiveObserved,
      queuedCount: queue.length,
      startedCount,
      completedCount,
      cancelledCount,
      failedCount,
      hitCount,
      inFlightOpenCount,
      missCount,
      hitRate: totalOpens > 0 ? hitCount / totalOpens : null,
    };
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    cancelIdleSchedule();
    queue.length = 0;
    for (const entry of tracked.values()) {
      entry.state = 'cancelled';
      entry.controller.abort();
    }
    tracked.clear();
  }

  return {
    syncTargets,
    recordDocumentOpen,
    readStats,
    dispose,
  };
}
