import type Database from 'better-sqlite3';
import type { CommandApprovalControlPort } from 'src/domains/commands';
import type { ConversationAttentionMeta } from '../../application/conversation-attention';

interface ConversationMetaRow {
  conversation_id: string;
  project_id: string | null;
  project_name: string | null;
  title: string | null;
}

/**
 * 为 conversation-attention 提供只读 SQLite 与 Commands 事实：
 * - 命令审批按前台根运行及其递归子运行归属过滤，与 conversation-activity 同口径；
 * - 挂起交互读取运行元数据里的 interactionId，用于同一提问跨状态波动去重；
 * - 定时运行同时核对运行描述符与定时运行记录，不把用户后续在同一对话里的追问误判成定时来源。
 */
export function createConversationAttentionFactsAdapter(
  db: Database.Database,
  approvals: Pick<CommandApprovalControlPort, 'readControlPending'>,
) {
  let descendantRunsStmt: Database.Statement<[string, string, string], { id: string }> | undefined;
  let pendingInteractionStmt: Database.Statement<[string], { interaction_id: string | null }> | undefined;
  let scheduledDescriptorStmt: Database.Statement<[string]> | undefined;
  let scheduledTaskRunStmt: Database.Statement<[string]> | undefined;
  let conversationMetaStmt: Database.Statement<[string], ConversationMetaRow> | undefined;

  return {
    readPendingApprovalIds(conversationId: string, rootRunId: string): readonly string[] {
      const pending = approvals.readControlPending(conversationId);
      if (!pending || pending.length === 0) return [];
      descendantRunsStmt ??= db.prepare<[string, string, string], { id: string }>(`
        WITH RECURSIVE scope(id) AS (
          SELECT id FROM runs WHERE id = ? AND conversation_id = ?
          UNION ALL
          SELECT child.id FROM runs child
          JOIN scope parent ON child.parent_run_id = parent.id
          WHERE child.conversation_id = ?
        )
        SELECT id FROM scope
      `);
      const scope = new Set(descendantRunsStmt.all(rootRunId, conversationId, conversationId).map(row => row.id));
      return pending
        .filter(item => item.status === 'awaiting_reply' && scope.has(item.agent_run_id))
        .map(item => item.approval_request_id);
    },

    readPendingInteractionId(runId: string): string | null {
      pendingInteractionStmt ??= db.prepare<[string], { interaction_id: string | null }>(
        `SELECT json_extract(metadata_json, '$.awaitingUser.interaction.interactionId') AS interaction_id
         FROM runs WHERE id = ?`,
      );
      const value = pendingInteractionStmt.get(runId)?.interaction_id;
      return typeof value === 'string' && value.trim().length > 0 ? value : null;
    },

    isScheduledRun(runId: string): boolean {
      scheduledDescriptorStmt ??= db.prepare<[string]>(
        `SELECT 1 FROM agent_run_descriptors
         WHERE run_id = ? AND json_extract(descriptor_json, '$.options.scheduled_run') IS NOT NULL
         LIMIT 1`,
      );
      if (scheduledDescriptorStmt.get(runId) !== undefined) return true;
      scheduledTaskRunStmt ??= db.prepare<[string]>(
        'SELECT 1 FROM scheduled_task_runs WHERE run_id = ? LIMIT 1',
      );
      return scheduledTaskRunStmt.get(runId) !== undefined;
    },

    async readConversationMeta(conversationId: string): Promise<ConversationAttentionMeta | null> {
      conversationMetaStmt ??= db.prepare<[string], ConversationMetaRow>(`
        SELECT c.conversation_id, c.project_id, p.name AS project_name, c.title
        FROM conversations c
        LEFT JOIN projects p ON p.id = c.project_id
        WHERE c.conversation_id = ?
      `);
      const row = conversationMetaStmt.get(conversationId);
      if (!row) return null;
      return {
        conversationId: row.conversation_id,
        projectId: row.project_id,
        projectName: row.project_name?.trim() || null,
        conversationTitle: row.title,
      };
    },
  };
}
