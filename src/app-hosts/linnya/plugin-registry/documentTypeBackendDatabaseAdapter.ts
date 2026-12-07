import { createWorkspaceWriteTransaction } from '../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import type { DocumentTypeBackendDatabase } from '@plugin/backend/documentTypeBackendHook';

const connections = new WeakMap<object, Database.Database>();

/** 只有 Host 门面可按已发出的适配器找回原连接，插件拿到的对象仍只有窄合同。 */
export function documentHookConnection(adapter: object) {
  return connections.get(adapter);
}

/**
 * 把主应用 SQLite 能力收窄到文档类型 hook 可见的稳定数据库合同。
 * 插件不能借结构类型偶然获得 better-sqlite3 的完整实例能力。
 */
export function adaptDocumentTypeBackendDatabase(
  db: Database.Database,
): DocumentTypeBackendDatabase {
  const adapter: DocumentTypeBackendDatabase = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        get(...params) {
          return statement.get(...params);
        },
        all(...params) {
          return statement.all(...params);
        },
        run(...params) {
          return statement.run(...params);
        },
      };
    },
    transaction(fn) {
      const immediate = createWorkspaceWriteTransaction(db, fn);
      return { immediate };
    },
  };
  connections.set(adapter,db);
  return adapter;
}
