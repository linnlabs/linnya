import type { FolderWatchPort, FolderWatchSubscription } from '../definitions/folderWatch';

interface Subscriber {
  disposed: boolean;
  readonly onWake: () => void;
  readonly onError: (error: unknown) => void;
}

interface SharedDirectoryEntry {
  readonly subscription: FolderWatchSubscription;
  readonly subscribers: Set<Subscriber>;
}

/**
 * 同一物理目录共用一份底层观察句柄。
 * 任一任务退订后立刻屏蔽其旧回调；最后一个订阅退出或观察出错时立即关闭底层句柄。
 */
export function createSharedDirectoryWatcher(port: FolderWatchPort) {
  const entries = new Map<string, SharedDirectoryEntry>();

  function subscribe(
    directory: string,
    handlers: {
      readonly onWake: () => void;
      readonly onError: (error: unknown) => void;
    },
  ): { readonly ok: true; unsubscribe(): void } | { readonly ok: false; readonly error: unknown } {
    let entry = entries.get(directory);
    if (!entry) {
      const subscribers = new Set<Subscriber>();
      let subscription: FolderWatchSubscription;
      try {
        subscription = port.watch(directory, {
          onChange() {
            const current = entries.get(directory);
            if (!current || current.subscription !== subscription) return;
            for (const subscriber of [...current.subscribers]) {
              if (!subscriber.disposed) subscriber.onWake();
            }
          },
          onError(error) {
            const current = entries.get(directory);
            if (!current || current.subscription !== subscription) return;
            entries.delete(directory);
            const active = [...current.subscribers];
            current.subscribers.clear();
            for (const subscriber of active) subscriber.disposed = true;
            try {
              subscription.close();
            } catch {
              // 句柄已失效时静默收尾，确保所有订阅方仍能收到撤下通知。
            }
            for (const subscriber of active) subscriber.onError(error);
          },
        });
      } catch (error) {
        return { ok: false, error };
      }
      entry = { subscription, subscribers };
      entries.set(directory, entry);
    }

    const subscriber: Subscriber = {
      disposed: false,
      onWake: handlers.onWake,
      onError: handlers.onError,
    };
    entry.subscribers.add(subscriber);

    return {
      ok: true,
      unsubscribe() {
        if (subscriber.disposed) return;
        subscriber.disposed = true;
        const current = entries.get(directory);
        if (!current) return;
        current.subscribers.delete(subscriber);
        if (current.subscribers.size === 0) {
          entries.delete(directory);
          try {
            current.subscription.close();
          } catch {
            // 关闭阶段避免旧句柄异常阻断其它任务清理。
          }
        }
      },
    };
  }

  function closeAll(): void {
    const active = [...entries.values()];
    entries.clear();
    for (const entry of active) {
      for (const subscriber of entry.subscribers) subscriber.disposed = true;
      entry.subscribers.clear();
      try {
        entry.subscription.close();
      } catch {
        // 停止宿主时继续释放其余句柄。
      }
    }
  }

  return {
    subscribe,
    closeAll,
    activeDirectoryCount: () => entries.size,
  };
}
