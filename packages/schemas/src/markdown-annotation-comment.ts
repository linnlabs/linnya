import { toReadModelAgentId } from './conversation/selected-agent';
import { excerptDocumentCommentText } from './document-comment-quote';
import type {
  DocumentCommentAuthor,
  DocumentCommentLabel,
  DocumentCommentReply,
  DocumentCommentThread,
} from './document-comments';
import type { MarkdownAnnotation, MarkdownAnnotationMeta, MarkdownAnnotationReply } from './markdown-annotation';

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

/** 正文里的一条批注，和它挂着的那一块。 */
export interface PlacedMarkdownAnnotation {
  readonly blockId: string;
  readonly label: DocumentCommentLabel;
  readonly annotation: MarkdownAnnotation;
}

export function toCommentReply(reply: MarkdownAnnotationReply): DocumentCommentReply {
  return {
    id: reply.id,
    author: readMarkdownAnnotationAuthor(reply),
    body: reply.content,
    createdAt: Date.parse(reply.createdAt),
  };
}

/** 与 {@link toCommentReply} 相反：把讨论里的回复写成批注里的样子，编辑器和后端共用。 */
export function toMarkdownAnnotationReply(reply: DocumentCommentReply): MarkdownAnnotationReply {
  return {
    id: reply.id,
    content: reply.body,
    createdAt: new Date(reply.createdAt).toISOString(),
    ...writeMarkdownAnnotationAuthor(reply.author),
  };
}

/**
 * 批注换算成一条讨论，编辑器和后端共用。现在指不指得到原文由调用方按各自手里的正文判断。
 * 批注没有另存名称和摘录：整段批注的摘录用这一段现在开头的文字，由列出时给。
 */
export function toCommentThread(
  { blockId, label, annotation }: PlacedMarkdownAnnotation,
  blockExcerpt: string | null = null,
): Omit<DocumentCommentThread, 'anchor'> {
  const quote = annotation.quote ?? null;
  return {
    id: annotation.id,
    author: readMarkdownAnnotationAuthor(annotation),
    body: annotation.content,
    createdAt: Date.parse(annotation.createdAt),
    target: { part: blockId, quote, label, excerpt: quote ? excerptDocumentCommentText(quote.text) : blockExcerpt },
    resolvedAt: annotation.state === 'resolved'
      ? Date.parse(annotation.resolvedAt ?? annotation.updatedAt)
      : null,
    replies: annotation.replies.map(toCommentReply),
  };
}
