import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import { createSemanticRecordPort, type SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { BaseColumnContext } from '../../shared/definitions/columnTypes';
import { createAgentNames, type AgentNames } from './agentNames';

export interface BaseRecordAccess {
  records: SemanticRecordPort;
  /** 共享选项来自字段所有者。基础标量读写无须解析选项。 */
  optionsFor?(fieldId: string): BaseColumnContext['options'];
  /** 执行者格子只存 Agent 的 ID，显示要按项目目录换成名字。 */
  agentName: AgentNames;
}
/** 由组合根按可信项目和调用者绑定；生产包不能用测试工厂代替此入口。 */
export type OpenBaseRecords = (scope: {
  db: DocumentTypeBackendReadDatabase;
  projectId: string;
}) => BaseRecordAccess;
export const openBaseRecords: OpenBaseRecords = ({ db, projectId }) => ({
  records: createSemanticRecordPort(db, projectId),
  agentName: createAgentNames(projectId),
});
export function baseDatabase(context: unknown): PluginSqliteDatabasePort {
  if (typeof context !== 'object' || !context || !('databaseService' in context))
    throw new Error('缺少工作区数据库。');
  const service = context.databaseService;
  if (
    typeof service !== 'object' ||
    !service ||
    !('getDb' in service) ||
    typeof service.getDb !== 'function'
  )
    throw new Error('缺少工作区数据库。');
  const db: unknown = service.getDb();
  if (!isDatabase(db)) throw new Error('无效的工作区数据库。');
  return db;
}
function isDatabase(db: unknown): db is PluginSqliteDatabasePort {
  return (
    typeof db === 'object' &&
    db !== null &&
    'prepare' in db &&
    typeof db.prepare === 'function' &&
    'transaction' in db &&
    typeof db.transaction === 'function' &&
    'exec' in db &&
    typeof db.exec === 'function'
  );
}
export function workspaceDatabase(manager: unknown) {
  if (
    !manager ||
    typeof manager !== 'object' ||
    !('getServices' in manager) ||
    typeof manager.getServices !== 'function'
  )
    throw new Error('缺少工作区服务。');
  return baseDatabase(manager.getServices());
}
