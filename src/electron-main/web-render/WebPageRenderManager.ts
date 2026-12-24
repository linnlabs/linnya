import {
  WebPageRenderError,
  type WebPageRenderParams,
  type WebPageRenderResult,
  type WebPageRenderer,
} from '../../tools/web/webread/definitions/webPageRenderer';
import type { WebPageRenderRuntime } from './definitions/webPageRenderRuntime';
import { electronWebPageRenderRuntime } from './electronWebPageRenderRuntime';
import { createSlotRenderSession, type SlotRenderSession } from './functions/createSlotRenderSession';

const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_PARTITION_PREFIX = 'web-render';

interface WebPageRenderWorkerLike {
  render(params: WebPageRenderParams): Promise<WebPageRenderResult>;
  dispose(): Promise<void>;
}

interface WorkerSlot {
  readonly slotIndex: number;
  readonly partition: string;
  worker: WebPageRenderWorkerLike | null;
  slotSession: SlotRenderSession | null;
  pendingDispose: Promise<void> | null;
  busy: boolean;
  idleSince: number;
}

interface PendingAcquire {
  readonly signal?: AbortSignal;
  readonly resolve: (slot: WorkerSlot) => void;
  readonly reject: (error: WebPageRenderError) => void;
  readonly abort: () => void;
}

export interface WebPageRenderManagerWorkerContext {
  readonly slotIndex: number;
  readonly partition: string;
}

export interface WebPageRenderManagerOptions {
  readonly maxConcurrency?: number;
  readonly idleTimeoutMs?: number;
  readonly runtime?: WebPageRenderRuntime;
  readonly partitionPrefix?: string;
  readonly createWorker?: (context: WebPageRenderManagerWorkerContext) => WebPageRenderWorkerLike;
}

export class WebPageRenderManager implements WebPageRenderer {
  private static singleton: WebPageRenderManager | null = null;

  private readonly maxConcurrency: number;
  private readonly idleTimeoutMs: number;
  private readonly runtime: WebPageRenderRuntime;
  private createWorker?: (slot: WorkerSlot) => WebPageRenderWorkerLike;
  private readonly slots: WorkerSlot[];
  private readonly waiters: PendingAcquire[] = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: WebPageRenderManagerOptions = {}) {
    this.maxConcurrency = Math.min(2, Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY));
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.runtime = options.runtime ?? electronWebPageRenderRuntime;
    const { createWorker } = options;
    if (createWorker) this.createWorker = ({ slotIndex, partition }) => createWorker({ slotIndex, partition });
    const partitionPrefix = options.partitionPrefix ?? DEFAULT_PARTITION_PREFIX;
    this.slots = Array.from({ length: this.maxConcurrency }, (_, slotIndex) => ({
      slotIndex,
      partition: `${partitionPrefix}:slot-${slotIndex}`,
      worker: null,
      slotSession: null,
      pendingDispose: null,
      busy: false,
      idleSince: 0,
    }));
  }

  static instance(): WebPageRenderManager {
    if (!WebPageRenderManager.singleton) {
      WebPageRenderManager.singleton = new WebPageRenderManager();
    }
    return WebPageRenderManager.singleton;
  }

  async render(params: WebPageRenderParams): Promise<WebPageRenderResult> {
    const slot = await this.acquire(params.signal);
    try {
      // 只有取得槽位的请求才加载实现。加载或创建失败都由 finally 归还槽位并唤醒队首。
      if (!this.createWorker) {
        const { WebPageRenderWorker } = await import('./WebPageRenderWorker');
        this.createWorker = target => {
          target.slotSession ??= createSlotRenderSession(this.runtime, target.partition);
          return new WebPageRenderWorker({
            runtime: this.runtime,
            partition: target.partition,
            session: target.slotSession.borrow(),
          });
        };
      }
      // 排队或加载期间可能退出或取消。复核后同步登记 worker，避免 dispose 漏掉它。
      this.assertCanRender(params.signal);
      slot.worker ??= this.createWorker(slot);
      return await slot.worker.render(params);
    } finally {
      this.release(slot);
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.clearIdleTimer();
    const error = new WebPageRenderError('unavailable', '本地网页渲染 manager 正在退出。');
    for (const waiter of this.waiters.splice(0)) {
      waiter.signal?.removeEventListener('abort', waiter.abort);
      waiter.reject(error);
    }
    const pendingWorkers = this.slots.map((slot) => {
      const worker = slot.worker;
      slot.worker = null;
      slot.busy = false;
      return Promise.all([
        slot.pendingDispose ?? Promise.resolve(),
        worker ? worker.dispose() : Promise.resolve(),
      ]);
    });
    await Promise.all(pendingWorkers);
    for (const slot of this.slots) {
      slot.slotSession?.dispose();
      slot.slotSession = null;
    }
    if (WebPageRenderManager.singleton === this) WebPageRenderManager.singleton = null;
  }

  private assertCanRender(signal?: AbortSignal): void {
    if (this.disposed) {
      throw new WebPageRenderError('unavailable', '本地网页渲染 manager 已退出。');
    }
    if (signal?.aborted) {
      throw new WebPageRenderError('aborted', '网页渲染已由调用方取消。');
    }
  }

  private acquire(signal?: AbortSignal): Promise<WorkerSlot> {
    this.assertCanRender(signal);
    const available = this.slots.find(slot => !slot.busy && slot.worker !== null)
      ?? this.slots.find(slot => !slot.busy && !slot.pendingDispose);
    if (available) {
      available.busy = true;
      this.scheduleIdleDispose();
      return Promise.resolve(available);
    }
    return new Promise<WorkerSlot>((resolve, reject) => {
      const pending: PendingAcquire = {
        signal,
        resolve,
        reject,
        abort: () => {
          const index = this.waiters.indexOf(pending);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new WebPageRenderError('aborted', '网页渲染已由调用方取消。'));
        },
      };
      signal?.addEventListener('abort', pending.abort, { once: true });
      this.waiters.push(pending);
    });
  }

  private release(slot: WorkerSlot): void {
    if (this.disposed) {
      slot.busy = false;
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      slot.busy = true;
      waiter.signal?.removeEventListener('abort', waiter.abort);
      waiter.resolve(slot);
      return;
    }
    slot.busy = false;
    slot.idleSince = Date.now();
    this.scheduleIdleDispose();
  }

  private scheduleIdleDispose(): void {
    this.clearIdleTimer();
    const idleSlots = this.slots.filter((slot) => !slot.busy && slot.worker !== null);
    if (idleSlots.length === 0) return;
    const earliestIdleSince = Math.min(...idleSlots.map((slot) => slot.idleSince));
    const delayMs = Math.max(0, earliestIdleSince + this.idleTimeoutMs - Date.now());
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      const cutoff = Date.now() - this.idleTimeoutMs;
      const expired = this.slots.filter((slot) => !slot.busy && slot.worker !== null && slot.idleSince <= cutoff);
      for (const slot of expired) {
        const worker = slot.worker;
        slot.worker = null;
        if (!worker) continue;
        const cleanup = worker.dispose().catch(() => undefined).finally(() => {
          // 回收中的请求都在同一 FIFO 中等待；清理完成本身就应唤醒队首。
          slot.pendingDispose = null;
          this.release(slot);
        });
        slot.pendingDispose = cleanup;
      }
      this.scheduleIdleDispose();
    }, delayMs);
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
