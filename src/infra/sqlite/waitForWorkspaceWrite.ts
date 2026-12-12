import { setTimeout as delay } from 'node:timers/promises';
import type Database from 'better-sqlite3';
import { createWorkspaceWriteTransaction } from './workspaceWriteTransaction';

/** 工作线程可能正在发布整列。争用的是进入事务的写锁，业务回调一旦开始就绝不重试。 */
export async function waitForWorkspaceWrite<T>(
  db: Database.Database,
  write: () => T,
  signal?: AbortSignal,
  workspaceIsPublishing?: () => boolean
): Promise<T> {
  const timeout = db.pragma('busy_timeout', { simple: true });
  if (typeof timeout !== 'number') throw new Error('SQLite 写锁等待配置无效');
  let lastAttempt = performance.now();
  let deadline = lastAttempt + timeout;
  let entered = false;
  const run = createWorkspaceWriteTransaction(db, () => {
    entered = true;
    db.pragma('busy_timeout = ' + timeout);
    return write();
  });
  for (;;) {
    signal?.throwIfAborted();
    db.pragma('busy_timeout = 0');
    try {
      return run();
    } catch (error) {
      // 自己的字段线程已经拿到写锁时，这段可观察的排队时间不占其他连接的 busy_timeout。
      // 仍由调用的取消信号约束总时长。业务回调取得锁后只执行一次。
      const now = performance.now();
      if (workspaceIsPublishing?.()) deadline += now - lastAttempt;
      lastAttempt = now;
      if (
        entered ||
        !(error instanceof Error && 'code' in error && error.code === 'SQLITE_BUSY') ||
        now >= deadline
      )
        throw error;
    } finally {
      // 连接选项仅在同步尝试期间生效，其他请求不会继承这个超时值。
      db.pragma('busy_timeout = ' + timeout);
    }
    await delay(Math.min(20, Math.max(0, deadline - performance.now())), undefined, { signal });
  }
}
