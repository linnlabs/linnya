import type Database from 'better-sqlite3';
import { toReadModelAgentId, toReadModelRootAgent, type DocumentVersionAuthor } from '@app/schemas';
import { createSqliteActionLedger, type ActionLedgerVersionActor } from 'src/domains/action-ledger';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readProjectConversationTitles } from '../../../adapters/persistence/event-store';

/**
 * 历史列表里每一版是谁改的：按版本身份查行动账本里登记到这一版的记录，再合上对话标题。
 *
 * 对话标题只给 Agent 运行（run、subrun）：经命令行的改动落在 CLI 工具会话里，那不是用户的对话，
 * 界面只说是谁经命令行改的。对话已删除或不属于文档当前项目时不给标题。
 * 没有账本记录的版本（早于账本、或入口没有登记）不在结果里，界面只显示时间。
 */
export function readDocumentVersionAuthors(
  db: Database.Database,
  documentId: string,
  versionIds: readonly string[],
): ReadonlyMap<string, DocumentVersionAuthor> {
  // 不属于任何项目的文档没有入账（账本按项目组织），也就没有可给的执行者。
  const projectId = new WorkspaceService(db).getNode(documentId)?.project_id;
  if (!projectId) return new Map();
  const actors = createSqliteActionLedger(db).readVersionActors(documentId, versionIds);
  const conversationIds = [...actors.values()]
    .filter(isAgentRun)
    .flatMap(actor => (actor.conversationId === null ? [] : [actor.conversationId]));
  const titles = readProjectConversationTitles(db, projectId, conversationIds);
  return new Map([...actors].map(([versionId, actor]) => [versionId, {
    actor: actor.actorKind,
    pluginId: actor.pluginId,
    agentId: toReadModelAgentId(actor.agentId),
    rootAgent: toReadModelRootAgent(actor.actorKind, actor.rootAgentId),
    // 调用方自报的名称只标在它自己经命令行的写入上，与项目概览同一规则。
    externalExecutor: actor.actorKind === 'external' ? actor.externalExecutor : null,
    conversationTitle: isAgentRun(actor) && actor.conversationId !== null
      ? titles.get(actor.conversationId) ?? null
      : null,
  }]));
}

function isAgentRun(actor: ActionLedgerVersionActor): boolean {
  return actor.actorKind === 'run' || actor.actorKind === 'subrun';
}
