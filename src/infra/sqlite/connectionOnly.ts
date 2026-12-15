import Database from 'better-sqlite3';

export const DATABASE_BUSY_TIMEOUT_MS = 5000;
export const DATABASE_CACHE_SIZE_KIB = 64_000;
export const DATABASE_MMAP_SIZE_BYTES = 268_435_456;

/** 主连接与 Worker 使用同一 pragma；必须在 schema 版本准入之后调用。 */
export function configureSqliteConnection(db: Database.Database): void {
  db.pragma('foreign_keys = ON');
  db.pragma(`busy_timeout = ${DATABASE_BUSY_TIMEOUT_MS}`);
  db.pragma('journal_mode = WAL');
  // better-sqlite3 编译期已设 DEFAULT_WAL_SYNCHRONOUS=1 与 DEFAULT_CACHE_SIZE=-16000（16 MiB），
  // 但 DEFAULT_MMAP_SIZE=0。这里显式锁定 synchronous=NORMAL，
  // 并将单连接页缓存上限提升至 64 MiB、启用 256 MiB mmap 加速大库读。
  //
  // 不要设 temp_store = MEMORY。它会让保存点的回退日志也只留在内存，而 SQLite 在每条带触发器的写入
  // 结束时都从头遍历这份日志；嵌套事务期间日志只增不减，批量写因此越写越慢（项目里已有几张表时，
  // 导入 327 行会让主线程一次停住 3 秒多）。默认设置下日志满 64 KiB 就转到临时文件，没有这个问题。
  // 临时表和常规规模的排序本来就在页缓存里完成，放内存没有可测的收益。
  db.pragma('synchronous = NORMAL');
  db.pragma(`cache_size = -${DATABASE_CACHE_SIZE_KIB}`);
  db.pragma(`mmap_size = ${DATABASE_MMAP_SIZE_BYTES}`);
}

/** 不建表、不迁移、不运行插件 lifecycle，只接纳 Host 已初始化的数据库。 */
export function openInitializedSqliteConnection(input: {
  readonly databasePath: string;
  readonly schemaVersion: number;
}): Database.Database {
  const db = new Database(input.databasePath);
  try {
    const version: unknown = db.pragma('user_version', { simple: true });
    if (version !== input.schemaVersion) {
      throw new Error(
        `initializeConnectionOnly() 要求主进程先完成 initialize()：db user_version=${String(version)}，` +
          `app SCHEMA_VERSION=${input.schemaVersion}。worker 连接不得自行 bootstrap schema 或插件 lifecycle。`
      );
    }
    configureSqliteConnection(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
