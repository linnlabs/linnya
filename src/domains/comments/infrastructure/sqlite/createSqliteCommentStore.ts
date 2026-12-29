import type Database from 'better-sqlite3';
import { excerptDocumentCommentText, locateDocumentCommentQuote } from '@app/schemas';
import type { DocumentCommentPartDescription } from '@linnya/plugin-host-contract/backend/documentComments';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { DocumentCommentError } from '../../definitions/commentError';
import type { DocumentCommentStore } from '../../definitions/commentStore';
import { arrangeCommentThreads } from '../../functions/arrangeCommentThreads';
import { resolveCommentQuoteText } from '../../functions/resolveCommentQuoteText';
import { openDocumentCommentTable } from './documentCommentTable';

/** 共用评论表里一份文档的存放处。文档类型只回答“这些部分现在是什么样子”。 */
export function createSqliteCommentStore(params: {
  readonly db: Database.Database;
  readonly documentId: string;
  readonly describeParts: (parts: readonly string[]) => readonly DocumentCommentPartDescription[];
  /** 事务提交后、确有改动时调用一次。 */
  readonly onChanged: () => void;
}): DocumentCommentStore {
  const table = openDocumentCommentTable(params.db, params.documentId);

  return {
    async list(threadIds, anchor) {
      const threads = table.threads(threadIds);
      if (threads.length === 0) return [];
      const listed = arrangeCommentThreads(threads, params.describeParts([...new Set(threads.map(thread => thread.target.part))]));
      return anchor ? listed.filter(thread => thread.anchor === anchor) : listed;
    },

    async locate(part, words) {
      const described = params.describeParts([part]).find(value => value.part === part);
      if (!described) throw new DocumentCommentError('part_not_found');
      return { part, match: words === null ? null : resolveCommentQuoteText(described.text, words) };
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
      const { result, changed } = createWorkspaceWriteTransaction(params.db, () => table.edit(operation))();
      if (changed) params.onChanged();
      return result;
    },
  };
}
