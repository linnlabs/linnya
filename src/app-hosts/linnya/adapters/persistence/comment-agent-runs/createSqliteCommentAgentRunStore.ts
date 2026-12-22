import type Database from 'better-sqlite3';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import type { CommentAgentRunRecord, CommentAgentRunStore } from '../../../application/comment-agent-runs';

interface CommentAgentRunRow {
  readonly document_id: string;
  readonly thread_id: string;
  readonly agent_id: string;
  readonly conversation_id: string;
  readonly run_id: string;
  readonly reply_by: CommentAgentRunRecord['replyBy'];
  readonly started_at: number;
  readonly outcome: CommentAgentRunRecord['outcome'];
}

function toRecord(row: CommentAgentRunRow): CommentAgentRunRecord {
  return {
    documentId: row.document_id,
    threadId: row.thread_id,
    agentId: ConversationSelectedAgentIdSchema.parse(row.agent_id),
    conversationId: row.conversation_id,
    runId: row.run_id,
    replyBy: row.reply_by,
    startedAt: row.started_at,
    outcome: row.outcome,
  };
}

export function createSqliteCommentAgentRunStore(db: Database.Database): CommentAgentRunStore {
  return {
    readDocument: documentId => db.prepare<[string], CommentAgentRunRow>(
      'SELECT * FROM comment_agent_runs WHERE document_id = ? ORDER BY started_at, rowid',
    ).all(documentId).map(toRecord),

    readOpen: () => db.prepare<[], CommentAgentRunRow>(
      'SELECT * FROM comment_agent_runs WHERE outcome IS NULL ORDER BY document_id, started_at, rowid',
    ).all().map(toRecord),

    save(records) {
      const insert = db.prepare(`INSERT OR REPLACE INTO comment_agent_runs
        (document_id, thread_id, agent_id, conversation_id, run_id, reply_by, started_at, outcome)
        VALUES (@documentId, @threadId, @agentId, @conversationId, @runId, @replyBy, @startedAt, @outcome)`);
      createWorkspaceWriteTransaction(db, () => {
        for (const record of records) insert.run(record);
      })();
    },

    settle({ documentId, threadId, runId }, outcome) {
      db.prepare('UPDATE comment_agent_runs SET outcome = ? WHERE document_id = ? AND thread_id = ? AND run_id = ?')
        .run(outcome, documentId, threadId, runId);
    },

    remove({ documentId, threadId, runId }) {
      db.prepare('DELETE FROM comment_agent_runs WHERE document_id = ? AND thread_id = ? AND run_id = ?')
        .run(documentId, threadId, runId);
    },
  };
}
