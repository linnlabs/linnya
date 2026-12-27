import type Database from 'better-sqlite3';
import { readStoredRunActor } from 'src/domains/action-ledger';
import { SqliteRunDescriptorStore } from 'src/app-hosts/linnya/adapters/persistence/run-descriptors';
import { PromptKeys } from '@app/schemas';
import { SQLiteRunRegistryStore } from '../../../adapters/persistence/run-registry';
import { isForegroundRootRun } from '../../conversation-control';
import type { DecisionCaller } from '../../conversation-decisions';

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

/** 同步子运行归档在根运行下，但不能沿这条关系继承跨对话的决策权。 */
export async function readDecisionCaller(
  db: Database.Database, agentRunId: string | undefined, conversationId: string | undefined,
  externalSender: DecisionCaller['externalSender'],
): Promise<DecisionCaller | null> {
  const descriptor = await readOriginRun(db, agentRunId, conversationId);
  if (!descriptor) return null;
  const registry = new SQLiteRunRegistryStore(db);
  const owner = db.prepare<[string], { projectId: string | null }>(
    'SELECT project_id AS projectId FROM conversations WHERE conversation_id = ?',
  ).get(descriptor.conversationId);
  return {
    conversationId: descriptor.conversationId,
    projectId: owner?.projectId ?? null,
    externalSender,
    runId: descriptor.runId,
    commandPermission: descriptor.commandPermission,
    isLeadRun() {
      if (agentRunId !== descriptor.runId || descriptor.child || descriptor.options?.scheduled_run || descriptor.options?.host_tool_call
        || descriptor.agentSpec.id !== PromptKeys.DEFAULT || descriptor.request.promptKey !== PromptKeys.DEFAULT
        || !descriptor.request.availableTools?.includes('shell')) return false;
      const run = registry.loadRecord(agentRunId);
      return !!run && run.conversationId === descriptor.conversationId && run.status === 'running'
        && run.agentSpecId === PromptKeys.DEFAULT && isForegroundRootRun(run);
    },
  };
}

/** 只有在场用户可以提出一并处理。同步子运行不能借用根身份，单次 Shell 提权也不改变对话档位。 */
export async function canRequestConfirmation(db: Database.Database, agentRunId: string | undefined, conversationId: string) {
  const descriptor = await readOriginRun(db, agentRunId, conversationId);
  if (!descriptor || descriptor.runId !== agentRunId || descriptor.child || descriptor.options?.scheduled_run
    || descriptor.options?.host_tool_call || descriptor.commandPermission.status !== 'available'
    || descriptor.commandPermission.snapshot.permission_level === 'read_only') return false;
  const run = new SQLiteRunRegistryStore(db).loadRecord(descriptor.runId);
  return !!run && run.conversationId === conversationId && run.status === 'running' && isForegroundRootRun(run);
}
