import type Database from 'better-sqlite3';
import { createSqliteCustomAgents, type CustomAgents } from 'src/domains/custom-agents';
import { getRegisteredAgentDefinitions } from '../../../plugin-registry/builtin';

function reservedAgentNames(): readonly string[] {
  return getRegisteredAgentDefinitions().map(definition =>
    definition.displayName?.trim() || definition.description.trim() || definition.id
  );
}

/** 组合根创建用户自定义 Agent 服务；保存、版本与清理规则仍归 custom-agents domain。 */
export function createRuntimeCustomAgents(db: Database.Database): CustomAgents {
  return createSqliteCustomAgents(db, {
    reservedNames: reservedAgentNames,
    now: () => Date.now(),
  });
}
