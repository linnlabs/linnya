/**
 * 工作区共用一个 WAL 文件。在读取业务前置条件前取得写锁，让并发写者在事务入口等待；
 * 如果等到 UPDATE 才升级锁，过期的读快照无法靠 busy_timeout 恢复。
 * 返回可重复调用的同步事务，嵌套时沿用 better-sqlite3 的 savepoint。
 */
export function createWorkspaceWriteTransaction<Args extends unknown[], Result>(
  db: NoInfer<{ transaction(fn: (...args: Args) => Result): { immediate(...args: Args): Result } }>,
  operation: (...args: Args) => Result,
): (...args: Args) => Result {
  return db.transaction(operation).immediate;
}

/** 兼容已发布的插件工作线程合同：直接调用与显式 immediate 都是写事务。 */
export function createPluginWorkspaceWriteTransaction<Result>(
  db: NoInfer<{ transaction(fn: () => Result): { immediate(): Result } }>,
  operation: () => Result,
) {
  const run = createWorkspaceWriteTransaction(db, operation);
  return Object.assign(() => run(), { immediate: run });
}
