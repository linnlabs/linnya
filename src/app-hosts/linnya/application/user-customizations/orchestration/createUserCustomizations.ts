import type Database from 'better-sqlite3';
import { createRuntimeCustomAgents } from '../../custom-agents';
import { withCustomAgentChangePublishing } from '../functions/withCustomAgentChangePublishing';
import type { UserCustomizations, UserCustomizationsPublisher } from '../definitions/userCustomizations';

/** 生产环境只在路由配置处调用一次；界面和命令行都用返回的这一份，推送才不会漏。 */
export function createUserCustomizations(
  db: Database.Database,
  publisher: UserCustomizationsPublisher,
): UserCustomizations {
  return {
    customAgents: withCustomAgentChangePublishing(
      createRuntimeCustomAgents(db), publisher.publishCustomAgentsChanged,
    ),
  };
}
