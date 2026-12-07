import type Database from 'better-sqlite3';
import { assertProjectExists } from 'src/domains/projects';
import { listRegisteredAgentDefinitions } from '../../../agent-registry/agentDefinitionResolver';
import { projectAgentEntries } from '../functions/projectAgentEntries';

/** 启停属于工作区，项目身份由项目 owner 核实；每次重读以便已经打开的端口立即看到停用。 */
export function readProjectAgents(db: Database.Database, projectId: string) {
  assertProjectExists(db, projectId);
  return projectAgentEntries(listRegisteredAgentDefinitions());
}
