import {
  createMarkdownAnnotation,
  writeMarkdownAnnotationAuthor,
  type DocumentCommentReply,
  type MarkdownAnnotation,
  type MarkdownAnnotationReply,
} from '@app/schemas';
import type { StoredCommentThread } from 'src/domains/comments';

export const toIsoTime = (at: number): string => new Date(at).toISOString();

export function toMarkdownAnnotationReply(reply: DocumentCommentReply): MarkdownAnnotationReply {
  return {
    id: reply.id,
    content: reply.body,
    createdAt: toIsoTime(reply.createdAt),
    ...writeMarkdownAnnotationAuthor(reply.author),
  };
}

export function toMarkdownAnnotation({ id, author, body, createdAt, target }: Pick<
  StoredCommentThread, 'id' | 'author' | 'body' | 'createdAt' | 'target'
>): MarkdownAnnotation {
  return createMarkdownAnnotation({
    id,
    content: body,
    ...writeMarkdownAnnotationAuthor(author),
    timestamp: toIsoTime(createdAt),
    ...(target.quote ? { quote: target.quote } : {}),
  });
}

/**
 * 把评论表里的讨论并进正文里同一个编号的批注。
 *
 * 以正文为准：文字、已有的回复都不动，只补上段落不在的那段时间里新写的回复和“已解决”。
 * 没有要补的就原样返回，不让正文多出一次无谓的改动。
 */
export function addKeptComments(annotation: MarkdownAnnotation, kept: StoredCommentThread): MarkdownAnnotation {
  const present = new Set(annotation.replies.map(reply => reply.id));
  const added = kept.replies.filter(reply => !present.has(reply.id)).map(toMarkdownAnnotationReply);
  const resolvedAt = annotation.state === 'confirmed' && kept.resolvedAt !== null ? toIsoTime(kept.resolvedAt) : null;
  if (added.length === 0 && resolvedAt === null) return annotation;
  const times = [annotation.updatedAt, ...added.map(reply => reply.createdAt), ...(resolvedAt === null ? [] : [resolvedAt])];
  return {
    ...annotation,
    updatedAt: toIsoTime(Math.max(...times.map(Date.parse))),
    replies: [...annotation.replies, ...added],
    ...(resolvedAt === null ? {} : { state: 'resolved' as const, resolvedAt }),
  };
}
