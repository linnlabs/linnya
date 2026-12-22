import type Database from 'better-sqlite3';
import {
  DocumentCommentAuthorSchema,
  DocumentCommentLabelSchema,
  DocumentCommentQuoteSchema,
  excerptDocumentCommentText,
  locateDocumentCommentQuote,
  type DocumentCommentReply,
} from '@app/schemas';
import type { DocumentCommentPartDescription } from '@linnya/plugin-host-contract/backend/documentComments';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { DocumentCommentError } from '../../definitions/commentError';
import type { DocumentCommentStore, StoredCommentThread } from '../../definitions/commentStore';
import { arrangeCommentThreads } from '../../functions/arrangeCommentThreads';
import { resolveCommentQuoteText } from '../../functions/resolveCommentQuoteText';

/** 删除后这么久还能撤回；过期的在同一份文档下一次删除时清掉。 */
const DELETED_COMMENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

interface ReplyRow {
  readonly id: string;
  readonly thread_id: string;
  readonly author_json: string;
  readonly body: string;
  readonly created_at: number;
  readonly deleted_at: number | null;
}

/** 列的空与非空由表的 CHECK 保证，见 commentSchema。 */
interface ThreadRow extends Omit<ReplyRow, 'thread_id'> {
  readonly thread_id: null;
  readonly part: string;
  readonly quote_json: string | null;
  readonly label_json: string;
  readonly excerpt: string | null;
  readonly resolved_at: number | null;
}

type CommentRow = ReplyRow | ThreadRow;

function toReply(row: CommentRow): DocumentCommentReply {
  return {
    id: row.id,
    author: DocumentCommentAuthorSchema.parse(JSON.parse(row.author_json)),
    body: row.body,
    createdAt: row.created_at,
  };
}

/** 输入是一份文档里没删除的行，按写的先后。讨论本身已删除的，它的回复跟着不显示。 */
function toThreads(rows: readonly CommentRow[]): StoredCommentThread[] {
  const threads = new Map<string, StoredCommentThread & { readonly replies: DocumentCommentReply[] }>();
  for (const row of rows) {
    if (row.thread_id !== null) continue;
    threads.set(row.id, {
      ...toReply(row),
      target: {
        part: row.part,
        quote: row.quote_json === null ? null : DocumentCommentQuoteSchema.parse(JSON.parse(row.quote_json)),
        label: DocumentCommentLabelSchema.parse(JSON.parse(row.label_json)),
        excerpt: row.excerpt,
      },
      resolvedAt: row.resolved_at,
      replies: [],
    });
  }
  for (const row of rows) if (row.thread_id !== null) threads.get(row.thread_id)?.replies.push(toReply(row));
  return [...threads.values()];
}

/** 共用评论表里一份文档的存放处。文档类型只回答“这些部分现在是什么样子”。 */
export function createSqliteCommentStore(params: {
  readonly db: Database.Database;
  readonly documentId: string;
  readonly describeParts: (parts: readonly string[]) => readonly DocumentCommentPartDescription[];
  /** 事务提交后、确有改动时调用一次。 */
  readonly onChanged: () => void;
}): DocumentCommentStore {
  const { db, documentId } = params;
  const live = 'document_id = ? AND deleted_at IS NULL';
  const order = 'ORDER BY created_at, rowid';

  const readRow = db.prepare<[string, string], CommentRow>('SELECT * FROM document_comments WHERE document_id = ? AND id = ?');
  const readDocument = db.prepare<[string], CommentRow>(`SELECT * FROM document_comments WHERE ${live} ${order}`);
  const readThreadRows = db.prepare<[string, string, string], CommentRow>(
    `SELECT * FROM document_comments WHERE ${live} AND (id = ? OR thread_id = ?) ${order}`,
  );

  const readThread = (threadId: string): StoredCommentThread | undefined =>
    toThreads(readThreadRows.all(documentId, threadId, threadId))[0];

  return {
    async list(threadIds) {
      const threads = threadIds
        ? threadIds.flatMap(threadId => readThread(threadId) ?? [])
        : toThreads(readDocument.all(documentId));
      if (threads.length === 0) return [];
      return arrangeCommentThreads(threads, params.describeParts([...new Set(threads.map(thread => thread.target.part))]));
    },

    async resolvePart(part) {
      return part;
    },

    async resolveQuote(part, text) {
      const described = params.describeParts([part]).find(value => value.part === part);
      if (!described) throw new DocumentCommentError('part_not_found');
      return resolveCommentQuoteText(described.text, text);
    },

    async resolveTarget(part, quote) {
      const described = params.describeParts([part]).find(value => value.part === part);
      if (!described) throw new DocumentCommentError('part_not_found');
      if (quote && !locateDocumentCommentQuote(block => (block === 0 ? described.text : null), quote)?.intact) {
        throw new DocumentCommentError('quote_not_found');
      }
      return {
        part,
        quote,
        label: described.label,
        excerpt: excerptDocumentCommentText(quote ? quote.text : described.text),
      };
    },

    write(operation) {
      let changed = false;
      const run = (sql: string, ...values: readonly (string | number | null)[]): number => {
        const { changes } = db.prepare(sql).run(...values);
        if (changes > 0) changed = true;
        return changes;
      };
      const result = createWorkspaceWriteTransaction(db, () => operation({
        exists: commentId => readRow.get(documentId, commentId) !== undefined,

        find(commentId) {
          const row = readRow.get(documentId, commentId);
          if (!row || row.deleted_at !== null) return null;
          const thread = readThread(row.thread_id ?? row.id);
          return thread ? { thread, reply: row.thread_id === null ? null : toReply(row) } : null;
        },

        insertThread({ id, author, body, createdAt, target }) {
          run(`INSERT INTO document_comments (document_id, id, part, quote_json, label_json, excerpt, author_json, body, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          documentId, id, target.part, target.quote && JSON.stringify(target.quote), JSON.stringify(target.label),
          target.excerpt, JSON.stringify(author), body, createdAt);
        },

        insertReply(threadId, { id, author, body, createdAt }) {
          run(`INSERT INTO document_comments (document_id, id, thread_id, author_json, body, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`, documentId, id, threadId, JSON.stringify(author), body, createdAt);
        },

        updateBody(commentId, body) {
          run('UPDATE document_comments SET body = ? WHERE document_id = ? AND id = ?', body, documentId, commentId);
        },

        remove(commentId, at) {
          run('UPDATE document_comments SET deleted_at = ? WHERE document_id = ? AND id = ?', at, documentId, commentId);
          run('DELETE FROM document_comments WHERE document_id = ? AND deleted_at < ?', documentId, at - DELETED_COMMENT_RETENTION_MS);
        },

        restore(commentId) {
          const row = readRow.get(documentId, commentId);
          if (!row) return null;
          // 所在讨论也删掉了：单独撤回一条回复没有地方可放，要撤回的是整条讨论。
          if (row.thread_id !== null && readRow.get(documentId, row.thread_id)?.deleted_at !== null) return null;
          run('UPDATE document_comments SET deleted_at = NULL WHERE document_id = ? AND id = ? AND deleted_at IS NOT NULL',
            documentId, commentId);
          return row.thread_id ?? row.id;
        },

        setResolved(threadIds, resolvedAt) {
          for (const threadId of threadIds) {
            run('UPDATE document_comments SET resolved_at = ? WHERE document_id = ? AND id = ?', resolvedAt, documentId, threadId);
          }
        },
      }))();
      if (changed) params.onChanged();
      return result;
    },
  };
}
