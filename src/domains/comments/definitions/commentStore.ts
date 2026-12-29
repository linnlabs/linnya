import type {
  DocumentCommentQuote,
  DocumentCommentReply,
  DocumentCommentTarget,
  DocumentCommentThread,
} from '@app/schemas';
import type { DocumentCommentQuoteTextResolution } from '../functions/resolveCommentQuoteText';

/** 存着的一条讨论。现在指不指得到原文不保存，列出时才算。 */
export type StoredCommentThread = Omit<DocumentCommentThread, 'anchor'>;

/**
 * 一份文档的评论存放处。共用评论表是一种，Markdown 正文是另一种，操作编排分不出差别。
 *
 * 存放处只管读写，不判断谁能做什么：规则只在 `functions/commentPermissions.ts` 写一份，由编排统一检查。
 */
export interface DocumentCommentStore {
  /** 按内容先后列出讨论并算好 `anchor`；给出编号时只要这几条，已删除的讨论不在结果里。按位置筛选时只列内容已被删除的讨论。 */
  readonly list: (threadIds?: readonly string[], anchor?: 'deleted') => Promise<readonly DocumentCommentThread[]>;
  /**
   * 把调用方给的部分编号换成完整编号（Markdown 支持块短引用），并在这一部分的文字里找原文。
   * 没给原文时 `match` 为 null；这一部分没有了抛 `part_not_found`。
   */
  readonly locate: (part: string, words: string | null) => Promise<{
    readonly part: string;
    readonly match: DocumentCommentQuoteTextResolution | null;
  }>;
  /**
   * 写新评论前核对内容还在，并记下它现在叫什么、是什么文字。
   * 这一部分没有了抛 `part_not_found`，选中的文字没有了抛 `quote_not_found`。
   */
  readonly resolveTarget: (part: string, quote: DocumentCommentQuote | null) => Promise<DocumentCommentTarget>;
  /** 在一个写事务里读、判断、改；中途抛错则全部撤回。提交后确有改动才发通知。 */
  readonly write: <Result>(operation: (transaction: DocumentCommentTransaction) => Result) => Result;
}

export interface DocumentCommentTransaction {
  /** 编号有没有被占用。共用评论表里刚删除、还能撤回的也占着；Markdown 删掉的已经不在正文里，不算。 */
  readonly exists: (commentId: string) => boolean;
  /** 找一条评论所在的讨论；`reply` 为 null 表示它就是第一条。已删除的找不到。 */
  readonly find: (commentId: string) => {
    readonly thread: StoredCommentThread;
    readonly reply: DocumentCommentReply | null;
  } | null;
  readonly insertThread: (thread: Omit<StoredCommentThread, 'replies' | 'resolvedAt'>) => void;
  readonly insertReply: (threadId: string, reply: DocumentCommentReply) => void;
  readonly updateBody: (commentId: string, body: string, at: number) => void;
  readonly remove: (commentId: string, at: number) => void;
  /**
   * 撤回删除，返回所在讨论的编号；没有可撤回的返回 null。没有被删除时原样返回。
   * Markdown 删掉的不在正文里了，总是没有可撤回的：撤回由编辑器完成。
   */
  readonly restore: (commentId: string) => string | null;
  /** `resolvedAt` 为 null 表示重新打开。 */
  readonly setResolved: (threadIds: readonly string[], resolvedAt: number | null, at: number) => void;
}
