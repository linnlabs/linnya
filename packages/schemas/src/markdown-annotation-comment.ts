import { toReadModelAgentId } from './conversation/selected-agent';
import type { DocumentCommentAuthor } from './document-comments';
import type { MarkdownAnnotationMeta, MarkdownAnnotationReply } from './markdown-annotation';

/** 用户写的批注在文件里的名字。界面按 `meta` 认出是用户，不显示它。 */
const USER_ANNOTATION_AUTHOR = 'User';
/** 外部调用方没报名字时写进文件的名字：`author` 不能为空，读回时再认成“没报”。 */
const UNNAMED_EXTERNAL_AUTHOR = 'Linnya CLI';

/** Markdown 批注里“谁写的”记成名字加来源，评论合同里是执行者。前端与后端都经过这一对换算。 */
export function readMarkdownAnnotationAuthor(
  written: Pick<MarkdownAnnotationReply, 'author' | 'meta'>,
): DocumentCommentAuthor {
  const { author, meta } = written;
  // 没有来源的回复只有两种写法会产生：早期编辑器的回复，名字固定（中文版写“用户”）；Agent 直接改批注的 JSON。
  if (!meta) {
    return author === USER_ANNOTATION_AUTHOR || author === '用户'
      ? { kind: 'user' }
      : { kind: 'agent', agentId: null, name: author, conversationId: null };
  }
  switch (meta.source) {
    case 'manual':
      return { kind: 'user' };
    case 'review':
      return { kind: 'agent', agentId: toReadModelAgentId(meta.agentId ?? null), name: author, conversationId: null };
    case 'agent':
      return {
        kind: 'agent',
        agentId: toReadModelAgentId(meta.agentId ?? null),
        name: author,
        conversationId: meta.conversationId ?? null,
      };
    case 'external':
      return {
        kind: 'external',
        name: author === UNNAMED_EXTERNAL_AUTHOR ? null : author,
        conversationId: meta.conversationId ?? null,
      };
  }
}

export function writeMarkdownAnnotationAuthor(
  author: DocumentCommentAuthor,
): { readonly author: string; readonly meta: MarkdownAnnotationMeta } {
  if (author.kind === 'user') return { author: USER_ANNOTATION_AUTHOR, meta: { source: 'manual' } };
  const conversation = author.conversationId === null ? {} : { conversationId: author.conversationId };
  if (author.kind === 'external') {
    return { author: author.name ?? UNNAMED_EXTERNAL_AUTHOR, meta: { source: 'external', ...conversation } };
  }
  return {
    author: author.name,
    meta: { source: 'agent', ...(author.agentId === null ? {} : { agentId: author.agentId }), ...conversation },
  };
}
