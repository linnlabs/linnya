import type Database from 'better-sqlite3';
import type { CustomAgents, CustomAgentsOptions } from '../../definitions/customAgents';
import { createCustomAgents } from '../../orchestration/createCustomAgents';
import { createSqliteCustomAgentStore } from './createSqliteCustomAgentStore';

export function createSqliteCustomAgents(
  db: Database.Database,
  options: CustomAgentsOptions,
): CustomAgents {
  return createCustomAgents(createSqliteCustomAgentStore(db), options);
}
