import { DEFAULT_PROMPT_KEY, toReadModelAgentId, type DocumentCommentAuthor } from '@app/schemas';
import { projectAgentEntries } from '../../application/project-agents/functions/projectAgentEntries';
import { getAllRegisteredAgentDefinitionsForStaticCatalog } from '../../plugin-registry/builtin';

/** 包括已停用的：停用以后，旧评论和还没写回的回复仍要说得出是谁。 */
function readAgentNames(): ReadonlyMap<string, string> {
  return new Map(projectAgentEntries(getAllRegisteredAgentDefinitionsForStaticCatalog())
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
