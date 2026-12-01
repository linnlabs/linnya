/** 返回同步写事务；先取得工作区写锁，再读取本次操作的前置条件。 */
export declare function createWorkspaceWriteTransaction<Args extends unknown[], Result>(
  db: NoInfer<{ transaction(fn: (...args: Args) => Result): { immediate(...args: Args): Result } }>,
  operation: (...args: Args) => Result,
): (...args: Args) => Result;
