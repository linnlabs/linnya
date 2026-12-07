import Database from 'better-sqlite3';

/** 同步操作的身份只用于区分同一事件循环中的两次提交。提交和保存点仍完全由 SQLite 管理。 */
export class WorkspaceDatabase extends Database {
  private sequence = 0;
  private current = 0;

  private scope<F extends (...args: never[]) => unknown>(operation: F): F {
    const db = this;
    return new Proxy(operation, {
      apply(target, receiver, args) {
        if (db.current) return Reflect.apply(target, receiver, args);
        db.current = ++db.sequence;
        try {
          return Reflect.apply(target, receiver, args);
        } finally {
          db.current = 0;
        }
      },
    });
  }

  get operationId() {
    return this.current;
  }

  override transaction<F extends (...args: never[]) => unknown>(operation: F) {
    return super.transaction(this.scope(operation));
  }

  override prepare<P extends unknown[] | object = unknown[], R = unknown>(sql: string) {
    const statement = super.prepare<P, R>(sql);
    // 独立 DML 也是一个事务，包括它引起的级联；显式事务中的语句沿用外层身份。
    if (!statement.readonly) statement.run = this.scope(statement.run);
    return statement;
  }
}
