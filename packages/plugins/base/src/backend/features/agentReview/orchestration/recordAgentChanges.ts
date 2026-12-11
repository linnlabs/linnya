import { randomUUID } from 'node:crypto';
import type { BackendPluginCliExecutionContext } from '@plugin/backend/pluginCli';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseAgentGroupHeader } from '../../../../shared/features/agentReview/messages';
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
    const ids = [...new Set(changes.map(change => change.rowId))];
    const records = mergeReviewRecords(existing ? repository.readRecords(existing.id, ids) : [], changes, version);
    const group: BaseAgentGroupHeader = {
      id: existing?.id ?? randomUUID(),
      conversationId,
      ...(executor ? { executor } : {}),
      runIds: [...new Set([...(existing?.runIds ?? []), agentRunId])],
      lastWriteAt: now,
      version,
    };
    if (existing) repository.saveHeader(group);
    else repository.start(source, group);
    repository.saveRecords(group.id, records, ids);
    if (repository.empty(group.id)) repository.remove(group.id);
  };
}
export type AgentChangeRecorder = NonNullable<ReturnType<typeof createAgentChangeRecorder>>;
