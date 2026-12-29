import type {
  DocumentCommentAuthor,
  DocumentCommentCommand,
  DocumentCommentFailureCode,
  DocumentCommentQuote,
  DocumentCommentReply,
  DocumentCommentThread,
  DocumentCommentThreadsResponse,
} from '@app/schemas';
import { DocumentCommentError } from '../definitions/commentError';
import type { DocumentCommentStore, DocumentCommentTransaction, StoredCommentThread } from '../definitions/commentStore';
import {
  canDeleteReply,
  canDeleteThread,
  canEditComment,
  canResolveThread,
  canRestoreComment,
} from '../functions/commentPermissions';

function assertAllowed(allowed: boolean): void {
  if (!allowed) throw new DocumentCommentError('not_allowed');
}

function findComment(transaction: DocumentCommentTransaction, commentId: string) {
  const found = transaction.find(commentId);
  if (!found) throw new DocumentCommentError('comment_not_found');
  return found;
}

/** 回复、改、标记都要指到讨论本身；拿回复的编号来当讨论用时按找不到处理。 */
function findThread(transaction: DocumentCommentTransaction, threadId: string): StoredCommentThread {
  const { thread, reply } = findComment(transaction, threadId);
  if (reply) throw new DocumentCommentError('comment_not_found');
  return thread;
}

function assertUnusedId(transaction: DocumentCommentTransaction, commentId: string): void {
  if (transaction.exists(commentId)) throw new DocumentCommentError('comment_exists');
}

/** 命令行只有部分编号和一段原文时，先定位成 `create` 要的 `part` 与 `quote`。 */
export type DocumentCommentLocateOutcome =
  | { readonly status: 'located'; readonly part: string; readonly quote: DocumentCommentQuote | null }
  /** 原文在这一部分里出现多次，不猜是哪一处。 */
  | { readonly status: 'quote_ambiguous'; readonly occurrences: number }
  | { readonly status: 'failed'; readonly code: DocumentCommentFailureCode };

/** 改已有的评论。返回受影响的讨论编号；没有实际变化时不写，也就不会多发通知、多出版本。 */
function applyToExisting(
  transaction: DocumentCommentTransaction,
  command: Exclude<DocumentCommentCommand, { type: 'create' }>,
  author: DocumentCommentAuthor,
  now: number,
): readonly string[] {
  switch (command.type) {
    case 'reply': {
      findThread(transaction, command.threadId);
      assertUnusedId(transaction, command.commentId);
      const reply: DocumentCommentReply = { id: command.commentId, author, body: command.body, createdAt: now };
      transaction.insertReply(command.threadId, reply);
      return [command.threadId];
    }
    case 'edit': {
      const { thread, reply } = findComment(transaction, command.commentId);
      const comment = reply ?? thread;
      assertAllowed(canEditComment(author, comment));
      if (comment.body !== command.body) transaction.updateBody(comment.id, command.body, now);
      return [thread.id];
    }
    case 'delete': {
      const { thread, reply } = findComment(transaction, command.commentId);
      assertAllowed(reply ? canDeleteReply(author, reply) : canDeleteThread(author, thread));
      transaction.remove(command.commentId, now);
      return [thread.id];
    }
    case 'restore': {
      assertAllowed(canRestoreComment(author));
      const threadId = transaction.restore(command.commentId);
      if (threadId === null) throw new DocumentCommentError('comment_not_found');
      return [threadId];
    }
    case 'set_resolved': {
      assertAllowed(canResolveThread(author));
      const threads = [...new Set(command.threadIds)].map(threadId => findThread(transaction, threadId));
      // 已经是这个状态的不动，保留原来标记的时间。
      const changing = threads.filter(thread => (thread.resolvedAt !== null) !== command.resolved);
      if (changing.length > 0) {
        transaction.setResolved(changing.map(thread => thread.id), command.resolved ? now : null, now);
      }
      return threads.map(thread => thread.id);
    }
  }
}

/**
 * 评论的读写入口，界面、命令行都用它。执行者由入口给出，请求里带不进来。
 * 权限、编号和“有没有实际变化”只在这里判断，存放处只管存取。
 */
export function createDocumentCommentOperations(dependencies: {
  /** 找到这份文档的存放处；文档不在或不支持评论时抛 `DocumentCommentError`。 */
  readonly resolve: (documentId: string) => DocumentCommentStore;
  readonly reportFailure: (error: unknown) => void;
  readonly now?: () => number;
}) {
  const now = dependencies.now ?? Date.now;

  async function respond<Result>(
    read: () => Promise<Result>,
    failure: (code: DocumentCommentFailureCode) => Result,
  ): Promise<Result> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof DocumentCommentError) return failure(error.code);
      dependencies.reportFailure(error);
      return failure('comment_failed');
    }
  }

  const respondThreads = (read: () => Promise<readonly DocumentCommentThread[]>): Promise<DocumentCommentThreadsResponse> =>
    respond<DocumentCommentThreadsResponse>(
      async () => ({ success: true, threads: [...await read()] }),
      code => ({ success: false, code }),
    );

  return {
    list: (documentId: string, anchor?: 'deleted'): Promise<DocumentCommentThreadsResponse> =>
      respondThreads(async () => dependencies.resolve(documentId).list(undefined, anchor)),

    /** 只读：按部分编号和原文找到位置，结果直接交给 `apply({ type: 'create' })`。 */
    locate: (
      documentId: string, part: string, words: string | null,
    ): Promise<DocumentCommentLocateOutcome> => respond<DocumentCommentLocateOutcome>(async () => {
      const located = await dependencies.resolve(documentId).locate(part, words);
      if (located.match === null) return { status: 'located', part: located.part, quote: null };
      if (located.match.status === 'not_found') throw new DocumentCommentError('quote_not_found');
      return located.match.status === 'ambiguous'
        ? { status: 'quote_ambiguous', occurrences: located.match.occurrences }
        : { status: 'located', part: located.part, quote: located.match.quote };
    }, code => ({ status: 'failed', code })),

    apply: (
      documentId: string, command: DocumentCommentCommand, author: DocumentCommentAuthor,
    ): Promise<DocumentCommentThreadsResponse> => respondThreads(async () => {
      const store = dependencies.resolve(documentId);
      if (command.type !== 'create') {
        const affected = store.write(transaction => applyToExisting(transaction, command, author, now()));
        return store.list(affected);
      }
      const target = await store.resolveTarget(command.part, command.quote);
      store.write(transaction => {
        assertUnusedId(transaction, command.commentId);
        transaction.insertThread({ id: command.commentId, author, body: command.body, createdAt: now(), target });
      });
      return store.list([command.commentId]);
    }),
  };
}

export type DocumentCommentOperations = ReturnType<typeof createDocumentCommentOperations>;
