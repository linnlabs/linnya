import { getProjectTrashSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/project-trash/purgeJobs';
import { installRecordSubscriptions } from '../../domains/semantic-layer/infrastructure/sqlite/records/recordSubscriptions';
import { workspaceDocumentChangeSource } from '../../features/workspace/infrastructure/sqlite/workspaceDocumentChangeSource';
import { WorkspaceDatabase } from '../../infra/sqlite/workspaceDatabase';
import { createWorkspaceWriteTransaction } from '../../infra/sqlite/workspaceWriteTransaction';
/**
 * @file database.ts
 * @description DatabaseService - 统一的数据库连接和 Schema 管理服务。
 *
 * 职责：
 * 1. 管理 workspace.sqlite 的单一数据库连接
 * 2. 在应用启动时，自动收集并执行所有注册的 Schema Provider 的 DDL 语句
 * 3. 提供数据库连接给其他服务使用
 * 4. 处理数据库迁移和版本管理
 */

import Database from 'better-sqlite3';
import { getDocumentCommentSchemaProviders } from 'src/domains/comments';
import { getDocumentReferenceSchemaProviders } from 'src/domains/document-references';
import fs from 'node:fs';
import path from 'node:path';
import type { ISchemaProvider } from './database/schema-provider';
import { getWorkspaceSchemaProviders } from '../../features/workspace/infrastructure/sqlite/schema-providers';
import { getProjectDeletionSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/project-deletion';
import { completeConversationCommandPermissionSchema } from 'src/app-hosts/linnya/adapters/persistence/conversation-command-permissions/schema';
import { getCommentAgentRunSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/comment-agent-runs/commentAgentRunSchema';
import { completeScheduledTaskSchema, getScheduledTaskSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/scheduled-tasks/schema-providers';
import { getProjectSavedFilterSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/saved-filters';
import { getProjectProgressDocumentSchemaProviders } from 'src/app-hosts/linnya/adapters/persistence/workbench';
import { getConversationSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/event-store/schema-providers';
import { registrationSchema } from '../../app-hosts/linnya/adapters/persistence/inbox-automation/schema';
import { inboxSchema } from '../../app-hosts/linnya/adapters/persistence/inbox/schema';
import { getCitationRefClaimSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/citation-ref-claims/schema-provider';
import { getConversationFilesSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/conversation-files/schema-providers';
import { getCommandApprovalsSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/command-approvals/schema-providers';
import { getCommandCardSettlementsSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/command-card-settlements/schema-providers';
import { getCheckpointerSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/checkpointer/schema-providers';
import { getRunDescriptorSchemaProviders } from '../../app-hosts/linnya/adapters/persistence/run-descriptors/schema-providers';
import { getRunCostSchemaProviders } from '../../app-hosts/linnya/adapters/token-accounting/schema-providers';
import { getTelemetrySchemaProviders } from '../../app-hosts/linnya/adapters/telemetry/schema-providers';
import { getAssetSchemaProviders } from '../../domains/assets/features/asset-ledger/infrastructure/sqlite/schemaProviders';
import { getMarkdownSchemaProviders } from '../../domains/markdown/features/document-storage/infrastructure/sqlite/schemaProviders';
import { getActionLedgerSchemaProviders } from '../../domains/action-ledger/infrastructure/sqlite/schemaProviders';
import { getSemanticLayerSchemaProviders } from '../../domains/semantic-layer/infrastructure/sqlite/schemaProviders';
import { getColorPaletteSchemaProviders } from '../../domains/color-palette/infrastructure/sqlite/schemaProviders';
import { getCustomAgentsSchemaProviders } from '../../domains/custom-agents/infrastructure/sqlite/schemaProviders';
import { getPluginStateSchemaProviders } from '../../features/plugins/infrastructure/sqlite/schema-providers';
import { WORKSPACE_DATABASE_FILE_NAME } from '../../shared/runtime-paths';
import { getWorkspaceDataPath } from '../../shared/utils/pathManager';
import {
  assertSupportedHostSchemaVersion,
  runMigrationStep,
  SCHEMA_VERSION,
} from './database/migrations';
import type { DatabaseStartupProgressPort } from './database/databaseStartupProgress';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { configureSqliteConnection, openInitializedSqliteConnection } from '../../infra/sqlite/connectionOnly';
export { DATABASE_BUSY_TIMEOUT_MS } from '../../infra/sqlite/connectionOnly';

/** `PRAGMA auto_vacuum` 的取值：2 = INCREMENTAL。 */
const AUTO_VACUUM_INCREMENTAL = 2;

export type DatabaseLifecycleBootstrap = (db: Database.Database) => void;

export interface DatabaseInitializeOptions {
  /**
   * 中文说明：插件 lifecycle 属于 Linnya app host 的启动编排，不属于基础 DB 连接能力。
   * 由 Electron 主进程显式注入，避免 worker 线程仅为了打开 SQLite 连接就静态加载插件运行时/Electron。
   */
  readonly lifecycleBootstrap?: DatabaseLifecycleBootstrap;
}

/** 初始化在这两处暂停：版本准入后（已知要跑几步 Host 迁移）和每个迁移步骤完成后。 */
type DatabaseInitializationStep =
  | { readonly kind: 'admitted'; readonly pendingHostSteps: number }
  | { readonly kind: 'migrated'; readonly completedSteps: number };

export class DatabaseService {
  private db: Database.Database | null = null;
  private readonly dbPath: string;
  private readonly providers: ISchemaProvider[];

  constructor(dbPath?: string) {
    // 确定数据库文件路径 - *** 修改：支持自定义路径用于测试 ***
    if (dbPath) {
      this.dbPath = dbPath;
    } else {
      const workspaceDataPath = getWorkspaceDataPath();
      this.dbPath = path.join(workspaceDataPath, WORKSPACE_DATABASE_FILE_NAME);
    }

    // 注册所有 Schema Providers
    this.providers = [
      ...getWorkspaceSchemaProviders(),
      ...getDocumentReferenceSchemaProviders(),
      ...getDocumentCommentSchemaProviders(),
      ...getAssetSchemaProviders(),
      ...getMarkdownSchemaProviders(),
      ...getActionLedgerSchemaProviders(),
      ...getPluginStateSchemaProviders(),
      ...getConversationSchemaProviders(),
      ...getScheduledTaskSchemaProviders(),
      ...getCommentAgentRunSchemaProviders(),
      ...getSemanticLayerSchemaProviders(),
      ...getColorPaletteSchemaProviders(),
      ...getCustomAgentsSchemaProviders(),
      ...getProjectDeletionSchemaProviders(),
      ...getProjectTrashSchemaProviders(),
      ...getProjectSavedFilterSchemaProviders(),
      ...getProjectProgressDocumentSchemaProviders(),
      ...getCitationRefClaimSchemaProviders(),
      inboxSchema,
      registrationSchema,
      ...getConversationFilesSchemaProviders(),
      ...getCommandApprovalsSchemaProviders(),
      ...getCommandCardSettlementsSchemaProviders(),
      ...getCheckpointerSchemaProviders(),
      ...getRunDescriptorSchemaProviders(),
      ...getRunCostSchemaProviders(),
      ...getTelemetrySchemaProviders(),
    ];

    console.log(`[DB-LIFECYCLE] CONSTRUCTOR | Database path set to: ${this.dbPath}`);
  }

  /**
   * 初始化数据库连接并创建所有表
   */
  initialize(options: DatabaseInitializeOptions = {}): void {
    if (this.db) {
      console.warn('[DatabaseService] Database already initialized');
      return;
    }
    try {
      console.log('[DatabaseService] Initializing database...');
      // 同步启动不报告进度：一次走完全部步骤。
      Array.from(this.initializationSteps(options));
      console.log('[DatabaseService] Database initialized successfully');
    } catch (error) {
      this.failInitialization(error);
    }
  }

  /**
   * 与 `initialize()` 走同一份步骤，但把进度交给宿主：先报告 `started` 并等它送达，
   * 再执行可能很久的同步步骤；Host 迁移逐步执行，步骤之间让出事件循环，让进度及时送出。
   */
  async initializeWithStartupProgress(
    options: DatabaseInitializeOptions & { readonly progress: DatabaseStartupProgressPort }
  ): Promise<void> {
    if (this.db) {
      console.warn('[DatabaseService] Database already initialized');
      return;
    }
    try {
      let upgrading = false;
      let totalSteps = 1;
      for (const step of this.initializationSteps(options)) {
        if (step.kind === 'admitted') {
          upgrading = step.pendingHostSteps > 0;
          totalSteps = step.pendingHostSteps + 1;
          await options.progress.report({ state: 'started', upgrading, completedSteps: 0, totalSteps });
        } else {
          await options.progress.report({ state: 'progress', upgrading, completedSteps: step.completedSteps, totalSteps });
          await yieldToEventLoop();
        }
      }
      await options.progress.report({ state: 'finished', upgrading, completedSteps: totalSteps, totalSteps });
      console.log('[DatabaseService] Database initialized successfully');
    } catch (error) {
      this.failInitialization(error);
    }
  }

  /**
   * 唯一的初始化顺序：打开连接 → 版本准入 → 连接设置与建表 → 逐步 Host 迁移 → 插件 lifecycle → 依赖 DDL。
   * 在版本准入后和每个迁移步骤后暂停，让异步调用方报告进度；同步调用方直接走完。
   */
  private *initializationSteps(options: DatabaseInitializeOptions): Generator<DatabaseInitializationStep, void, undefined> {
    const isFreshDatabase = this.isFreshDatabaseTarget();
    const db = this.openConnection();
    const currentVersion = db.pragma('user_version', { simple: true }) as number;
    console.log(`[DatabaseService] Current DB version: ${currentVersion}, App schema version: ${SCHEMA_VERSION}`);
    if (!isFreshDatabase) {
      // 兼容性检查必须早于持久化 pragma、schema provider、插件 lifecycle 或索引写入。
      // 不受支持的数据库只报告处理方式，绝不在失败前混入当前结构。
      assertSupportedHostSchemaVersion(currentVersion);
    }
    const pendingHostSteps = isFreshDatabase ? 0 : Math.max(0, SCHEMA_VERSION - currentVersion);
    yield { kind: 'admitted', pendingHostSteps };

    this.prepareConnectionAndTables(db, isFreshDatabase);
    if (pendingHostSteps > 0) {
      console.log(`[DatabaseService] Database schema requires migration from v${currentVersion} to v${SCHEMA_VERSION}.`);
    } else if (!isFreshDatabase) {
      console.log('[DatabaseService] Database schema is up-to-date.');
    }
    for (let step = 0; step < pendingHostSteps; step += 1) {
      runMigrationStep(db, currentVersion + step);
      yield { kind: 'migrated', completedSteps: step + 1 };
    }

    // 插件 lifecycle 必须由 app-level orchestration 显式注入：
    // - installed_plugins / plugin_migrations 是宿主插件平台表，由当前 provider 建立；
    // - 插件 schema provider 不能放进 createTables()，否则会早于插件安装态执行；
    // - worker 只需要轻量 DB 连接，不能因为 import DatabaseService 静态加载 Electron/plugin runtime。
    installRecordSubscriptions(db, workspaceDocumentChangeSource);
    options.lifecycleBootstrap?.(db);
    this.createDependentSchema();
  }

  /** 初始化失败后不能继续通过 getDb() 使用半初始化连接。事务负责回滚当前步骤，这里收口连接生命周期。 */
  private failInitialization(error: unknown): never {
    console.error('[DatabaseService] Failed to initialize database:', error);
    this.close();
    throw error;
  }

  /**
   * 版本准入之后：新库先开启增量回收，再设置连接 pragma，然后建表。
   */
  private prepareConnectionAndTables(db: Database.Database, isFreshDatabase: boolean): void {
    if (isFreshDatabase) {
      // 只能在建第一张表之前设定。INCREMENTAL 让删除释放的页可以在空闲时小步归还磁盘，
      // 不必整库 VACUUM；已有库保持原设定，切换要整库重写，不在启动时做。
      db.pragma('auto_vacuum = INCREMENTAL');
    }
    this.configureConnection(db);

    // ============================================================
    // 核心契约：当前基线内，createTables() 每次 init 都跑。
    //
    // 原因：
    // 1) 所有 schema-provider DDL 都是 CREATE TABLE/INDEX IF NOT EXISTS
    //    形式，重复执行 100% 幂等无副作用。
    // 2) 新增 schema-provider 表不需要再配一条重复 migration；当前基线内的
    //    已有数据库也会执行幂等 DDL。
    // 3) 受支持基线内，schema-provider 的表 DDL 先于 runMigrations()，索引 DDL 后于
    //    runMigrations()。原因是 CREATE TABLE IF NOT EXISTS 不会给旧表补列，
    //    但 CREATE INDEX 会立即解析列名；新增列必须先由 migration 补齐。
    //
    // 注意：依赖 schema-provider DDL 始终保持幂等。新增/修改 DDL 时
    // 必须保持 IF NOT EXISTS / 不写 ALTER / 不写数据写入。
    // 详见 services/database/migrations/README.md。
    // ============================================================
    if (isFreshDatabase) {
      // 新库只建立“当前事实”，不能重放包含已暂停/退役能力的历史演进。
      // 表结构与版本戳放在同一事务中；若进程中断，下次不会把半成品误认成当前库。
      const bootstrapCurrentSchema = createWorkspaceWriteTransaction(db, () => {
        this.createTables();
        db.pragma(`user_version = ${SCHEMA_VERSION}`);
      });
      bootstrapCurrentSchema();
      console.log(
        `[DatabaseService] Fresh database bootstrapped directly at schema v${SCHEMA_VERSION}.`
      );
    } else {
      this.createTables();
    }
  }

  /**
   * 只打开连接，不应用 pragma。Host Schema 兼容性必须先用原始连接只读判断，
   * 避免被拒绝的数据库仅因检查就被切换 journal mode。
   */
  private openConnection(): Database.Database {
    if (this.db) {
      return this.db;
    }
    const db = new WorkspaceDatabase(this.dbPath);
    this.db = db;
    return db;
  }

  /**
   * 在版本准入之后统一设置 main / worker 连接 pragma。
   *
   * busy_timeout 必须覆盖每条正式连接：多连接 WAL 下写者仍互斥，否则并发写会
   * 直接抛 SQLITE_BUSY（见 F1-03）。
   */
  private configureConnection(db: Database.Database): void {
    configureSqliteConnection(db);
  }

  /**
   * fresh 身份只来自打开连接前明确的文件事实。已有 SQLite 即使 user_version=0，
   * 也可能是旧版或中断数据，不能伪装成新库绕过历史升级与诊断。
   */
  private isFreshDatabaseTarget(): boolean {
    if (this.dbPath === ':memory:') {
      return true;
    }
    if (!fs.existsSync(this.dbPath)) {
      return true;
    }
    return fs.statSync(this.dbPath).size === 0;
  }

  /**
   * Worker 线程专用：只打开连接 + 设 pragma，不建表 / 不迁移 / 不引导插件 lifecycle。
   *
   * 背景（F1-02）：worker 线程模块状态隔离，`getDatabaseService()` 在每个 worker 里是独立单例。
   * 过去 worker 直接调 `initialize()`，会在每个 worker、每次 spawn 重跑整套 schema bootstrap，
   * 还把本应主进程一次性的 `bootstrapBuiltinPluginLifecycle()` 拖进 worker 并发执行，
   * 与主进程/其他 worker 争抢插件状态表（见 DB-06 并发风险）。
   *
   * 契约（重要，勿改）：worker 由主进程任务队列在 app 启动后 spawn，主进程此时已完成 `initialize()`，
   * `workspace.sqlite` 的 schema 一定已就绪。worker 需要的只是一条带相同 pragma 的连接。
   * 若 schema 未就绪（`user_version` 与应用 `SCHEMA_VERSION` 不一致），说明调用时序被破坏，
   * 这里立即抛错而非静默重新 bootstrap——后者会掩盖时序问题并触发插件 lifecycle 并发执行。
   */
  initializeConnectionOnly(): void {
    if (this.db) {
      return;
    }
    this.db = openInitializedSqliteConnection({ databasePath: this.dbPath, schemaVersion: SCHEMA_VERSION });
  }

  private isDependentDdl(ddl: string): boolean {
    return /^\s*CREATE\s+(?:(?:UNIQUE\s+)?INDEX|VIEW|TRIGGER)\b/i.test(ddl);
  }

  private applyProviderSchemas(options: {
    label: string;
    shouldApply: (ddl: string) => boolean;
  }): void {
    if (!this.db) {
      throw new Error('[DatabaseService] Database not initialized');
    }

    console.log(`[DatabaseService] Creating ${options.label}...`);

    // 在事务中执行所有 DDL 语句
    const transaction = createWorkspaceWriteTransaction(this.db, () => {
      for (const provider of this.providers) {
        console.log(`[DatabaseService] Applying schema from provider: ${provider.name}`);
        const schemas = provider.getSchema();

        for (const ddl of schemas) {
          if (!options.shouldApply(ddl)) {
            continue;
          }
          try {
            this.db!.exec(ddl);
          } catch (error) {
            console.error(`[DatabaseService] Failed to execute DDL from ${provider.name}:`, error);
            console.error(`[DatabaseService] DDL statement:\n${ddl}`);
            throw error;
          }
        }

        console.log(`[DatabaseService] ✓ Schema from ${provider.name} applied successfully`);
      }
    });

    transaction();
    console.log(`[DatabaseService] All ${options.label} created successfully`);
  }

  /**
   * 遍历所有 Schema Providers 并执行非索引 DDL。
   *
   * 中文备注：
   * - 索引、视图和触发器在表迁移完成后建立，避免引用正在替换的旧表；
   * - 老库的旧表不会因为 CREATE TABLE IF NOT EXISTS 自动补列；
   * - 因此索引必须等 runMigrations() 补完新增列之后再创建。
   */
  private createTables(): void {
    this.applyProviderSchemas({
      label: 'tables',
      shouldApply: ddl => !this.isDependentDdl(ddl),
    });

    // this.applyPostSchemaMigrations(); // ⚠️ 废弃：迁移逻辑已移至 migrations.ts
  }

  /**
   * 迁移后再创建依赖最终表结构的索引、视图与触发器。
   */
  private createDependentSchema(): void {
    completeScheduledTaskSchema(this.getDb());
    completeConversationCommandPermissionSchema(this.getDb());
    this.applyProviderSchemas({
      label: 'indexes, views and triggers',
      shouldApply: ddl => this.isDependentDdl(ddl),
    });
  }

  /* ⚠️ 废弃：旧的硬编码迁移逻辑
  private applyPostSchemaMigrations(): void {
    if (!this.db) {
      return;
    }

    try {
      const columns = this.db.prepare('PRAGMA table_info(workspace_nodes)').all() as Array<{ name: string }>;
      const columnNames = new Set(columns.map((column) => column.name));

      if (!columnNames.has('last_opened_at')) {
        console.log('[DatabaseService] Applying migration: add workspace_nodes.last_opened_at');
        this.db.exec('ALTER TABLE workspace_nodes ADD COLUMN last_opened_at INTEGER');
      }

      if (!columnNames.has('access_count')) {
        console.log('[DatabaseService] Applying migration: add workspace_nodes.access_count');
        this.db.exec('ALTER TABLE workspace_nodes ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0');
      }

      if (!columnNames.has('tags')) {
        console.log('[DatabaseService] Applying migration: add workspace_nodes.tags');
        this.db.exec('ALTER TABLE workspace_nodes ADD COLUMN tags TEXT');
      }
    } catch (error) {
      console.error('[DatabaseService] Failed during post-schema migrations:', error);
      throw error;
    }
  }
  */

  /**
   * 获取数据库连接实例
   * @returns Database 实例
   */
  getDb(): Database.Database {
    if (!this.db) {
      console.error(
        '[DB-LIFECYCLE] GETDB | ❌❌❌ FAILED. DB not initialized when getDb() was called.'
      );
      throw new Error('[DatabaseService] Database not initialized. Call initialize() first.');
    }
    return this.db;
  }

  /**
   * 关闭数据库连接
   */
  close(): void {
    if (this.db) {
      console.log('[DatabaseService] Closing database connection...');
      try {
        // 仅在关闭前增量更新查询规划统计信息；设 analysis_limit=400 保证大库关闭耗时严格有界。
        this.db.pragma('analysis_limit = 400');
        this.db.pragma('optimize');
      } catch (error) {
        console.warn('[DatabaseService] PRAGMA optimize skipped during close:', error);
      }
      this.db.close();
      this.db = null;
      console.log('[DatabaseService] Database connection closed');
    }
  }

  /**
   * 把空闲页归还给文件系统，最多 `maxPages` 页，返回实际归还的页数。
   *
   * 只对 `auto_vacuum = INCREMENTAL` 的库生效（v70 起新建的库）；更早建立的库返回 0，
   * 它们的空闲页仍会被后续写入复用，缩小文件需要整库 VACUUM。每次调用是一个短写事务，
   * 调用方负责分批并在批次之间让出事件循环。
   */
  reclaimFreePages(maxPages: number): number {
    if (!this.db) {
      throw new Error('[DatabaseService] Database not initialized');
    }
    if (!Number.isSafeInteger(maxPages) || maxPages <= 0) {
      throw new Error('[DatabaseService] reclaimFreePages 需要正整数页数');
    }
    if (this.db.pragma('auto_vacuum', { simple: true }) !== AUTO_VACUUM_INCREMENTAL) return 0;
    const before = this.readFreePageCount();
    if (before === 0) return 0;
    this.db.pragma(`incremental_vacuum(${maxPages})`);
    return before - this.readFreePageCount();
  }

  /** 当前空闲页数；页大小见 `PRAGMA page_size`。 */
  readFreePageCount(): number {
    if (!this.db) {
      throw new Error('[DatabaseService] Database not initialized');
    }
    const value = this.db.pragma('freelist_count', { simple: true });
    if (typeof value !== 'number') throw new Error('[DatabaseService] freelist_count 不是数字');
    return value;
  }
}

// 导出单例实例
let databaseServiceInstance: DatabaseService | null = null;

export function getDatabaseService(): DatabaseService {
  if (!databaseServiceInstance) {
    databaseServiceInstance = new DatabaseService();
  }
  return databaseServiceInstance;
}
