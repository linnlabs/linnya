import {
  excerptDocumentCommentText,
  MarkdownAnnotationsSchema,
  readMarkdownAnnotationAuthor,
  type DocumentCommentLabel,
  type DocumentCommentReply,
  type MarkdownAnnotation,
  type MarkdownAnnotationReply,
} from '@app/schemas';
import { describeBlockName } from '@linnya/markdown-document-core/block-text';
import type { StoredCommentThread } from 'src/domains/comments';
import type { MarkdownDocJson } from '../../normalization/runtime';

/** 正文里的一条批注，和它挂着的那一块。 */
export interface PlacedMarkdownAnnotation {
  readonly blockId: string;
  readonly label: DocumentCommentLabel;
  readonly annotation: MarkdownAnnotation;
}

export function collectMarkdownAnnotations(document: MarkdownDocJson): PlacedMarkdownAnnotation[] {
  return document.content.flatMap(root => {
    const blockId = root.attrs?.id;
    const stored = root.attrs?.annotations;
    if (typeof blockId !== 'string' || !Array.isArray(stored) || stored.length === 0) return [];
    const label = describeBlockName(root);
    return MarkdownAnnotationsSchema.parse(stored).map(annotation => ({ blockId, label, annotation }));
  });
}

export function toCommentReply(reply: MarkdownAnnotationReply): DocumentCommentReply {
  return {
    id: reply.id,
    author: readMarkdownAnnotationAuthor(reply),
    body: reply.content,
    createdAt: Date.parse(reply.createdAt),
  };
}

/** 批注没有另存名称和摘录：整段批注的摘录用这一段现在开头的文字，由列出时给。 */
export function toCommentThread(
  { blockId, label, annotation }: PlacedMarkdownAnnotation,
  blockExcerpt: string | null = null,
): StoredCommentThread {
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
