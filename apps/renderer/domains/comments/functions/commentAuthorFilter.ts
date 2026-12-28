import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import type { CommentAuthorNameResolver } from '../definitions/commentUi';
import type { CommentMessageKey } from '../locales/commentMessages';
import { formatCommentAuthorName, orderCommentThreadsForList } from './commentPresentation';

/** 筛选下拉里表示“不过滤、显示全部作者”的哨兵值。 */
export const COMMENT_AUTHOR_FILTER_ALL = '__all__';

export interface CommentAuthorFormatOptions {
  readonly nameAuthor?: CommentAuthorNameResolver;
  readonly message: (key: CommentMessageKey) => string;
}

export interface CommentAuthorFilterGroup {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

/**
 * 计算一条讨论作者的稳定归组键：
 * - 用户固定归为 `user`；
 * - 带编号的 Agent 按 `agentId` 归为一位，不看历史保存的名字；
 * - 无编号的 Agent（默认 Agent 或缺少编号的旧审阅评论）与外部调用方按显示名归组。
 */
export function resolveCommentAuthorKey(
  author: DocumentCommentAuthor,
  options: CommentAuthorFormatOptions,
): string {
  if (author.kind === 'user') return 'user';
  if (author.kind === 'agent') {
    if (author.agentId !== null) return `agent:id:${author.agentId}`;
    return `agent:name:${formatCommentAuthorName(author, options)}`;
  }
  return `external:${formatCommentAuthorName(author, options)}`;
}

/**
 * 统计当前文档评论中的作者选项：
 * - 一条讨论只计在第一条评论的作者名下；
 * - 按讨论在列表里的先后顺序（正文顺序、内容已删除置底）记录首次出现的次序并汇总条数。
 */
export function summarizeCommentAuthors(
  threads: readonly DocumentCommentThread[],
  options: CommentAuthorFormatOptions,
): readonly CommentAuthorFilterGroup[] {
  const ordered = orderCommentThreadsForList(threads);
  const groups = new Map<string, { label: string; count: number }>();

  for (const thread of ordered) {
    const key = resolveCommentAuthorKey(thread.author, options);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(key, {
        label: formatCommentAuthorName(thread.author, options),
        count: 1,
      });
    }
  }

  return Array.from(groups.entries(), ([key, entry]) => ({
    key,
    label: entry.label,
    count: entry.count,
  }));
}

/** 按所选作者筛选讨论；选“全部作者”时原样返回。 */
export function filterThreadsByAuthor(
  threads: readonly DocumentCommentThread[],
  selectedAuthorKey: string,
  options: CommentAuthorFormatOptions,
): readonly DocumentCommentThread[] {
  if (selectedAuthorKey === COMMENT_AUTHOR_FILTER_ALL) return threads;
  return threads.filter(
    thread => resolveCommentAuthorKey(thread.author, options) === selectedAuthorKey,
  );
}

/** 所选作者已经没有任何评论，或当前列表只剩一位作者（下拉隐藏）时回到“全部作者”。 */
export function shouldResetAuthorFilter(
  groups: readonly CommentAuthorFilterGroup[],
  selectedAuthorKey: string,
): boolean {
  if (selectedAuthorKey === COMMENT_AUTHOR_FILTER_ALL) return false;
  if (groups.length <= 1) return true;
  return !groups.some(group => group.key === selectedAuthorKey);
}

/** 外部选中的讨论不属于当前筛选作者时，需要回到“全部作者”以显示并滚动到该条。 */
export function shouldResetAuthorFilterForThread(
  threads: readonly DocumentCommentThread[],
  activeThreadId: string | null,
  selectedAuthorKey: string,
  options: CommentAuthorFormatOptions,
): boolean {
  if (activeThreadId === null || selectedAuthorKey === COMMENT_AUTHOR_FILTER_ALL) return false;
  const thread = threads.find(item => item.id === activeThreadId);
  if (!thread) return false;
  return resolveCommentAuthorKey(thread.author, options) !== selectedAuthorKey;
}
