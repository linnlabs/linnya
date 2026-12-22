import type {
  DocumentCommentAuthor,
  DocumentCommentFailureCode,
  DocumentCommentLabel,
  DocumentCommentReply,
  DocumentCommentTarget,
  DocumentCommentThread,
} from '@app/schemas';
import type {
  CommentAuthorNameResolver,
  CommentThreadGroupView,
  PartitionedCommentThreads,
} from '../definitions/commentUi';
import type { CommentMessageKey } from '../locales/commentMessages';

/** 同一处多条评论默认最多显示四行，超出部分收起为“还有 N 条”。 */
export const COMMENT_GROUP_FOLD_LIMIT = 4;

export function isAgentCommentAuthor(author: DocumentCommentAuthor): boolean {
  return author.kind === 'agent';
}

export function getCommentConversationId(author: DocumentCommentAuthor): string | null {
  return author.kind === 'user' ? null : author.conversationId;
}

/**
 * 解析评论作者显示名：
 * - 用户固定显示为 “我”；
 * - Agent 优先经宿主注册表取当前名称，已退役或未提供解析器时退回评论内保存的名字；
 * - 外部调用方显示自报名字，未报时显示 “Linnya CLI”。
 */
export function formatCommentAuthorName(
  author: DocumentCommentAuthor,
  options: {
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly message: (key: CommentMessageKey) => string;
  },
): string {
  if (author.kind === 'user') return options.message('comments.author.me');
  const resolved = options.nameAuthor?.(author)?.trim();
  if (resolved) return resolved;
  if (author.kind === 'agent') return author.name;
  return author.name ?? options.message('comments.author.externalFallback');
}

/** 取讨论的最后一条回复；没有回复时返回 null。 */
export function getLastCommentReply(
  thread: Pick<DocumentCommentThread, 'replies'>,
): DocumentCommentReply | null {
  if (thread.replies.length === 0) return null;
  return thread.replies[thread.replies.length - 1] ?? null;
}

/**
 * 判断一条未解决讨论是否属于“Agent 已回复”：
 * - 必须仍未解决；
 * - 至少有一条回复，且最后一条回复来自 Agent。
 * Agent 主动发起但无人回复的审阅评论不算“已回复”；用户跟进回复后说明讨论继续推进，也不再计入批量解决。
 */
export function isAgentRepliedThread(
  thread: Pick<DocumentCommentThread, 'resolvedAt' | 'replies'>,
): boolean {
  if (thread.resolvedAt !== null) return false;
  const lastReply = getLastCommentReply(thread);
  return lastReply !== null && lastReply.author.kind === 'agent';
}

export function listAgentRepliedThreadIds(
  threads: readonly Pick<DocumentCommentThread, 'id' | 'resolvedAt' | 'replies'>[],
): readonly string[] {
  return threads.filter(isAgentRepliedThread).map(thread => thread.id);
}

/** 保持原有内容顺序，同时稳定把“内容已删除”的讨论排到最后。 */
export function orderCommentThreadsForList(
  threads: readonly DocumentCommentThread[],
): readonly DocumentCommentThread[] {
  const active: DocumentCommentThread[] = [];
  const deleted: DocumentCommentThread[] = [];
  for (const thread of threads) {
    if (thread.anchor === 'deleted') deleted.push(thread);
    else active.push(thread);
  }
  return [...active, ...deleted];
}

/** 按未解决 / 已解决拆分成两页，每页内均保持内容顺序且内容已删除的排在最后。 */
export function partitionCommentThreads(
  threads: readonly DocumentCommentThread[],
): PartitionedCommentThreads {
  const ordered = orderCommentThreadsForList(threads);
  const unresolved: DocumentCommentThread[] = [];
  const resolved: DocumentCommentThread[] = [];
  for (const thread of ordered) {
    if (thread.resolvedAt === null) unresolved.push(thread);
    else resolved.push(thread);
  }
  return { unresolved, resolved };
}

/**
 * 同一处多条评论的收起规则：
 * - 不超过 4 条或用户已点开全部时全部显示；
 * - 要打开的那一条落在收起部分里时自动全部展开，避免选中项不可见。
 */
export function resolveVisibleGroupThreads(
  threads: readonly DocumentCommentThread[],
  activeThreadId: string | null,
  expandedAll: boolean,
): CommentThreadGroupView {
  if (expandedAll || threads.length <= COMMENT_GROUP_FOLD_LIMIT) {
    return { visible: threads, hiddenCount: 0, isExpanded: true };
  }
  const activeIndex = activeThreadId === null
    ? -1
    : threads.findIndex(thread => thread.id === activeThreadId);
  if (activeIndex >= COMMENT_GROUP_FOLD_LIMIT) {
    return { visible: threads, hiddenCount: 0, isExpanded: true };
  }
  return {
    visible: threads.slice(0, COMMENT_GROUP_FOLD_LIMIT),
    hiddenCount: threads.length - COMMENT_GROUP_FOLD_LIMIT,
    isExpanded: false,
  };
}

/** 解析评论指向位置的单行展示文字：有选中原文取原文，其次取摘录，最后取位置名称。 */
export function resolveCommentTargetText(
  target: DocumentCommentTarget,
  resolveLabel: (label: DocumentCommentLabel) => string,
): string {
  const quoteText = target.quote?.text.trim();
  if (quoteText) return quoteText;
  const excerpt = target.excerpt?.trim();
  if (excerpt) return excerpt;
  return resolveLabel(target.label);
}

/**
 * 将评论的 Markdown 正文去掉格式标记，用于收起态两行摘要和单行列表。
 * 保持同步、零重依赖，避免收起态触发 Markdown 渲染运行时加载。
 */
export function stripMarkdownToPlainText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, '\n');
  // 去掉围栏代码块的起止标记，保留代码内容。
  text = text.replace(/^[ \t]*(?:`{3,}|~{3,})[^\n]*$/gm, '');
  // 去掉水平分隔线。
  text = text.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, ' ');
  // 去掉标题、引用、任务列表与有序/无序列表前缀。
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');
  text = text.replace(/^[ \t]*(?:>[ \t]?)+/gm, '');
  text = text.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '');
  // 图片保留替代文字，链接保留可见文字。
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  // 去掉行内代码反引号。
  text = text.replace(/`+([^`]+)`+/g, '$1');
  // 去掉自定义行内标记、强调与删除线（保留标识符中的下划线如 foo_bar）。
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/~~([^~]+)~~/g, '$1');
  text = text.replace(/\+\+([^+]+)\+\+/g, '$1');
  text = text.replace(/==([^=]+)==/g, '$1');
  text = text.replace(/\*([^*\n]+)\*/g, '$1');
  text = text.replace(/(^|[\s\p{P}])_([^_\n]+)_(?=[\s\p{P}]|$)/gu, '$1$2');
  // 去掉行内 HTML 包装标签。
  text = text.replace(/<\/?(?:u|sub|sup|mark|strong|em|del|s|br)\b[^>]*>/gi, '');
  // 行内/块公式去掉 $ 定界符，保留可读表达式。
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, '$1');
  text = text.replace(/\$([^$\n]+)\$/g, '$1');
  return text.replace(/\s+/g, ' ').trim();
}

const FAILURE_CODE_TO_KEY: Readonly<Record<DocumentCommentFailureCode, CommentMessageKey>> = {
  document_not_found: 'comments.error.document_not_found',
  comments_unavailable: 'comments.error.comments_unavailable',
  comment_not_found: 'comments.error.comment_not_found',
  comment_exists: 'comments.error.comment_exists',
  part_not_found: 'comments.error.part_not_found',
  quote_not_found: 'comments.error.quote_not_found',
  not_allowed: 'comments.error.not_allowed',
  comment_failed: 'comments.error.comment_failed',
};

export function commentFailureMessageKey(code: DocumentCommentFailureCode): CommentMessageKey {
  return FAILURE_CODE_TO_KEY[code];
}
