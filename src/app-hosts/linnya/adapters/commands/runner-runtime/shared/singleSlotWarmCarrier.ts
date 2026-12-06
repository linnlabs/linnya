export interface SingleSlotWarmCarrier<TCarrier> {
  readonly isDisposed: () => boolean;
  readonly peek: () => TCarrier | undefined;
  /**
   * 将新的空白载体放入唯一槽位。若当前已 dispose 或槽位非空则返回 false，
   * 调用方必须自行退役该多余载体，避免产生孤儿进程。
   */
  put(carrier: TCarrier): boolean;
  /** 为当前仍在槽位中的载体启动空闲退役定时器；已被领取或替换时忽略。 */
  armIdleTimer(
    carrier: TCarrier,
    idleTimeoutMs: number,
    onIdleTimeout: (carrier: TCarrier) => void,
  ): void;
  /** 原子取出槽位中的载体并清除其空闲定时器。 */
  take(): TCarrier | undefined;
  /** 仅当槽位当前仍持有该精确实例时才移除它并清除其空闲定时器。 */
  evictIfCurrent(carrier: TCarrier): boolean;
  /** 登记正在退役的载体 Promise，确保 dispose() 等待全部退役完成。 */
  trackRetirement(retirement: Promise<void>): void;
  /** 关闭槽位：禁止后续入槽，退役当前空闲载体，并等待全部在途退役结束。 */
  dispose(retireCarrier: (carrier: TCarrier) => Promise<void>): Promise<void>;
}

interface SlotEntry<TCarrier> {
  readonly carrier: TCarrier;
  idleTimer?: NodeJS.Timeout;
}

/**
 * 通用单槽预热载体管理器。只负责槽位互斥、空闲定时器、退役追踪与关机排空，
 * 不携带 Command 或 Sandbox 的协议语义。
 */
export function createSingleSlotWarmCarrier<TCarrier>(): SingleSlotWarmCarrier<TCarrier> {
  const retirements = new Set<Promise<void>>();
  let slot: SlotEntry<TCarrier> | undefined;
  let disposed = false;
  let disposePromise: Promise<void> | undefined;

  function clearIdleTimer(entry: SlotEntry<TCarrier> | undefined): void {
    if (!entry?.idleTimer) return;
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }

  function trackRetirement(retirement: Promise<void>): void {
    const tracked = retirement.catch(() => undefined).finally(() => {
      retirements.delete(tracked);
    });
    retirements.add(tracked);
  }

  function take(): TCarrier | undefined {
    const entry = slot;
    if (!entry) return undefined;
    slot = undefined;
    clearIdleTimer(entry);
    return entry.carrier;
  }

  function evictIfCurrent(carrier: TCarrier): boolean {
    if (slot?.carrier !== carrier) return false;
    take();
    return true;
  }

  return Object.freeze({
    isDisposed: () => disposed,
    peek: () => slot?.carrier,
    put(carrier: TCarrier): boolean {
      if (disposed || slot) return false;
      slot = { carrier };
      return true;
    },
    armIdleTimer(
      carrier: TCarrier,
      idleTimeoutMs: number,
      onIdleTimeout: (carrier: TCarrier) => void,
    ): void {
      if (disposed || slot?.carrier !== carrier) return;
      clearIdleTimer(slot);
      const timer = setTimeout(() => {
        if (evictIfCurrent(carrier)) onIdleTimeout(carrier);
      }, idleTimeoutMs);
      timer.unref();
      slot.idleTimer = timer;
    },
    take,
    evictIfCurrent,
    trackRetirement,
    dispose(retireCarrier: (carrier: TCarrier) => Promise<void>): Promise<void> {
      if (disposePromise) return disposePromise;
      disposed = true;
      const current = take();
      if (current !== undefined) {
        trackRetirement(retireCarrier(current));
      }
      disposePromise = Promise.all([...retirements]).then(() => undefined);
      return disposePromise;
    },
  });
}
