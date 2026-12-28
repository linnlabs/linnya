import type Database from 'better-sqlite3';

/**
 * 同一数据库连接上的失效信号：写入方报告“这类事实可能变了”，读取方收到后自己重读。
 *
 * 调用点可能仍在 SQLite 事务内，监听者不能同步读写数据库；事务回滚时也可能已经通知，多读一次无害。
 * 按连接隔离，是因为测试与多工作区会同时打开几份数据库，一份的写入不该惊动另一份的读取方。
 */
export function createDatabaseSignal<Payload = void>() {
  const listenersByDatabase = new WeakMap<Database.Database, Set<(payload: Payload) => void>>();
  return {
    notify(db: Database.Database, payload: Payload): void {
      for (const listener of [...listenersByDatabase.get(db) ?? []]) {
        try {
          listener(payload);
        } catch {
          // 观察者故障不能回滚或打断事实写入，其他观察者照常收到。
          continue;
        }
      }
    },
    subscribe(db: Database.Database, listener: (payload: Payload) => void): () => void {
      const listeners = listenersByDatabase.get(db) ?? new Set();
      listenersByDatabase.set(db, listeners);
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
