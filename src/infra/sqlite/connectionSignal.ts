import type Database from 'better-sqlite3';

/**
 * 同一数据库连接上的失效通知：只说“事实可能变了”，读取方收到后重读，不把它当数据用。
 * 调用点可能仍在 SQLite 事务内，监听者不能同步读写数据库；事务回滚时也可能已经通知，多读一次无害。
 */
export function createConnectionSignal<Args extends readonly unknown[]>() {
  type Listener = (...args: Args) => void;
  const listenersByDatabase = new WeakMap<Database.Database, Set<Listener>>();
  return {
    notify(db: Database.Database, ...args: Args): void {
      const listeners = listenersByDatabase.get(db);
      if (!listeners) return;
      for (const listener of [...listeners]) {
        try {
          listener(...args);
        } catch {
          // 展示侧观察者故障不能回滚或打断事实写入，其他观察者照常收到。
          continue;
        }
      }
    },
    subscribe(db: Database.Database, listener: Listener): () => void {
      let listeners = listenersByDatabase.get(db);
      if (!listeners) {
        listeners = new Set();
        listenersByDatabase.set(db, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
