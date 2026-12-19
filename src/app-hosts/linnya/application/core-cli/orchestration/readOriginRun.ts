import type Database from 'better-sqlite3';
import { readStoredRunActor } from 'src/domains/action-ledger';
import { SqliteRunDescriptorStore } from 'src/app-hosts/linnya/adapters/persistence/run-descriptors';

/**
 * 命令是哪次根运行发起的。编号由 Host 冻结，但仍要核对它确实属于这段对话：
 * 写进对话或任务的归属一旦记错，之后的截断、权限和显示都会跟着错。
 */
export async function readOriginRun(
  db: Database.Database, agentRunId: string | undefined, conversationId: string | undefined,
) {
  if (!agentRunId || !conversationId) return null;
  const origin = readStoredRunActor(db, agentRunId, conversationId);
  const descriptor = origin ? await new SqliteRunDescriptorStore(db).load(origin.rootRunId) : null;
  return descriptor?.conversationId === conversationId ? descriptor : null;
}
