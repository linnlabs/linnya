import type Database from 'better-sqlite3';

type DecisionListener = () => void;

const listenersByDatabase = new WeakMap<Database.Database, Set<DecisionListener>>();

/**
 * 决策卡的失效信号，规则与运行状态信号相同：不带内容，调用点可能仍在事务内，
 * 监听者不能同步读写数据库；事务回滚时多读一次无害。
 * 答复的送达状态写入方也应在状态变化后调用，界面才会从“等待送达”变过去。
 */
export function notifyConversationDecisionsChanged(db: Database.Database): void {
  for (const listener of [...listenersByDatabase.get(db) ?? []]) {
    try {
      listener();
    } catch {
      // 展示侧观察者故障不能回滚或打断事实写入，其他观察者照常收到。
      continue;
    }
  }
}

export function subscribeConversationDecisions(db: Database.Database, listener: DecisionListener): () => void {
  const listeners = listenersByDatabase.get(db) ?? new Set();
  listenersByDatabase.set(db, listeners);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
