import type Database from 'better-sqlite3';
import { PromptKeys, type ConversationExternalSender } from '@app/schemas';
import type { CustomAgentChangeActor } from '@app/schemas/custom-agents';

export type AgentChangeAuthorization =
  | { readonly ok: true; readonly actor: CustomAgentChangeActor }
  | { readonly ok: false; readonly reason: string };

/**
 * 命令行里谁能建和改用户的 Agent：用户对话里的默认 Agent 自己，或从外部入口进来的调用方。
 * 定时运行、被找来帮忙的子运行、选中的其他 Agent 都没有用户在跟前，不能改用户的设置。
 * 身份只取 Host 登记的运行记录；定时运行登记的是另外的 Agent 编号，所以比较编号就够。
 */
export function authorizeAgentChange(db: Database.Database, run: {
  readonly conversationId: string | undefined;
  readonly agentRunId: string | undefined;
  readonly externalSender: ConversationExternalSender | undefined;
}): AgentChangeAuthorization {
  if (!run.conversationId || !run.agentRunId) {
    return { ok: false, reason: 'Agent changes require a conversation run.' };
  }
  if (run.externalSender) {
    return { ok: true, actor: { kind: 'external', name: run.externalSender.name ?? null } };
  }
  const row = db.prepare<[string, string], { parent_run_id: string | null; agent_spec_id: string | null }>(
    'SELECT parent_run_id, agent_spec_id FROM runs WHERE id = ? AND conversation_id = ?',
  ).get(run.agentRunId, run.conversationId);
  if (!row) return { ok: false, reason: 'The run that issued this command could not be verified.' };
  if (row.parent_run_id !== null) {
    return { ok: false, reason: 'An agent called for help cannot create or change agents. Return the suggestion to the caller instead.' };
  }
  if (row.agent_spec_id !== PromptKeys.DEFAULT) {
    return { ok: false, reason: `Only the default Linnya agent in a conversation with the user can create or change agents. This run uses "${row.agent_spec_id ?? 'unknown'}".` };
  }
  return { ok: true, actor: { kind: 'agent', agentId: null, conversationId: run.conversationId, runId: run.agentRunId } };
}
