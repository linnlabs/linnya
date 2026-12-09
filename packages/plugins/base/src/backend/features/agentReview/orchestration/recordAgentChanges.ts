import { randomUUID } from 'node:crypto';
import type { BackendPluginCliExecutionContext } from '@plugin/backend/pluginCli';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseAgentGroup } from '../../../../shared/features/agentReview/messages';
import { mergeReviewRecords } from '../functions/reviewRules';
import type { RecordChange } from '../definitions/recordChange';
import { agentReviewRepository } from '../persistence/agentReviewRepository';

export function createAgentChangeRecorder(context: BackendPluginCliExecutionContext) {
  const { conversationId, agentRunId, externalSender: executor } = context;
  if (!conversationId || !agentRunId) return;
  const source = JSON.stringify([conversationId, executor?.entry ?? null, executor?.name ?? null]);
  return (
    db: PluginSqliteDatabasePort,
    table: string,
    changes: readonly RecordChange[],
    now: number
  ) => {
    if (!changes.length) return;
    const repository = agentReviewRepository(db, table);
    const existing = repository.findSource(source);
    const version = (existing?.version ?? 0) + 1;
    const records = mergeReviewRecords(existing?.records ?? [], changes, version);
    if (!records.length && existing) {
      repository.remove(existing.id);
      return;
    }
    const group: BaseAgentGroup = {
      id: existing?.id ?? randomUUID(),
      conversationId,
      ...(executor ? { executor } : {}),
      runIds: [...new Set([...(existing?.runIds ?? []), agentRunId])],
      lastWriteAt: now,
      version,
      records,
    };
    if (existing) repository.save(group);
    else repository.start(source, group);
  };
}
export type AgentChangeRecorder = NonNullable<ReturnType<typeof createAgentChangeRecorder>>;
