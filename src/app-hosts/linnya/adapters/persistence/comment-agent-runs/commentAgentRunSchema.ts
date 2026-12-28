import type { ISchemaProvider } from 'src/shared/database/schema-provider';

/**
 * 每条讨论最近一次交给 Agent 的记录。
 *
 * - `thread_id` 没有外键：Markdown 的评论在正文里，不在评论表。讨论删掉后由编排清理。
 * - 文档彻底删除、对话删除时级联清掉：没有对话，既接不上原来的上下文，也打不开。
 */
export function getCommentAgentRunSchemaProviders(): ISchemaProvider[] {
  return [{ name: 'comment-agent-runs', getSchema: () => [
    `CREATE TABLE IF NOT EXISTS comment_agent_runs (
      document_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      reply_by TEXT NOT NULL CHECK(reply_by IN ('host', 'agent')),
      started_at INTEGER NOT NULL,
      outcome TEXT CHECK(outcome IN ('replied', 'no_reply')),
      PRIMARY KEY (document_id, thread_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_comment_agent_runs_open ON comment_agent_runs(document_id) WHERE outcome IS NULL`,
    `CREATE INDEX IF NOT EXISTS idx_comment_agent_runs_conversation ON comment_agent_runs(conversation_id)`,
  ] }];
}
