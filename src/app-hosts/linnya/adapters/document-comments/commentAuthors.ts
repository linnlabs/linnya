import type Database from 'better-sqlite3';
import { DEFAULT_PROMPT_KEY, toReadModelAgentId, type DocumentCommentAuthor } from '@app/schemas';
import { createRunAgentsReader, readStoredRunActor } from 'src/domains/action-ledger';
import { createRunExternalSenderReader } from '../persistence/run-registry/runExternalSenderReader';
import { projectAgentEntries } from '../../application/project-agents/functions/projectAgentEntries';
import { getUserAgentDefinitionSource } from '../../agent-registry/userAgentDefinitionSource';
import { getAllRegisteredAgentDefinitionsForStaticCatalog } from '../../plugin-registry/builtin';

/** 包括已停用的：停用以后，旧评论和还没写回的回复仍要说得出是谁。 */
function readAgentNames(): ReadonlyMap<string, string> {
  return new Map(projectAgentEntries([
    ...getAllRegisteredAgentDefinitionsForStaticCatalog(),
    ...(getUserAgentDefinitionSource()?.listCurrent() ?? []),
  ])
    .map(entry => [entry.id, entry.displayName]));
}

/** Agent 写评论时的作者。`runAgentId` 是运行登记里的 Agent，默认 Agent 在评论里没有编号。 */
export function createAgentCommentAuthor(
  runAgentId: string | null, conversationId: string | null,
): Extract<DocumentCommentAuthor, { kind: 'agent' }> {
  const agentId = toReadModelAgentId(runAgentId);
  const registeredId = agentId ?? DEFAULT_PROMPT_KEY;
  return { kind: 'agent', agentId, name: readAgentNames().get(registeredId) ?? registeredId, conversationId };
}

/**
 * 命令行和文件工具共用：这次写入按运行登记算哪个 Agent 或哪个外部调用方。
 * 外部发件人只在运行登记里冻结，找不到运行记录时按没报名字的外部调用方处理，仍可写但不能删别人的。
 */
export function resolveCommentAuthor(
  db: Database.Database,
  runId: string | undefined,
  conversationId: string | null,
): DocumentCommentAuthor {
  if (!runId) return { kind: 'external', name: null, conversationId };
  const actor = readStoredRunActor(db, runId, conversationId);
  if (!actor) return { kind: 'external', name: null, conversationId };
  // 外部发件人登记在根运行上，子任务与它的发起人共用评论身份。
  const externalSender = createRunExternalSenderReader(db)(actor.rootRunId);
  if (externalSender) return { kind: 'external', name: externalSender.name ?? null, conversationId };
  const agents = createRunAgentsReader(db)({ runId: actor.runId, rootRunId: actor.rootRunId });
  return createAgentCommentAuthor(agents.rootAgentId, conversationId);
}

/** 给命令行和 Agent 看的作者名。 */
export function createCommentAuthorFormatter(): (author: DocumentCommentAuthor) => string {
  const names = readAgentNames();
  return author => {
    if (author.kind === 'user') return '用户';
    if (author.kind === 'external') return author.name ?? 'Linnya CLI';
    if (author.agentId === null) return author.name;
    return names.get(author.agentId) ?? author.name;
  };
}
