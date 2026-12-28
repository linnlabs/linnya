import {
  readMarkdownAnnotationAuthor,
  type MarkdownAnnotation,
  type MarkdownAnnotationReply,
} from '@app/schemas';
import { canDeleteReply, canDeleteThread, canEditComment } from 'src/domains/comments';
import type { MarkdownAnnotationWriter } from './agentWrittenAnnotation';

const authored = (comment: Pick<MarkdownAnnotationReply, 'author' | 'meta'>) =>
  ({ author: readMarkdownAnnotationAuthor(comment) });

/** 文件里去掉一条批注注释等于删除整条讨论，能不能删按评论的统一规则。 */
export function canOmitAnnotation(writer: MarkdownAnnotationWriter, annotation: MarkdownAnnotation): boolean {
  return canDeleteThread(readMarkdownAnnotationAuthor(writer), {
    ...authored(annotation), replies: annotation.replies.map(authored),
  });
}

/**
 * 文件里改动一条已有批注时，只取评论规则允许写入者做的变化，规则本身在评论领域。
 *
 * 是否解决只由用户决定，所以状态一律以文档为准；作者、来源、时间和原文定位同样以文档为准，
 * 否则改掉来源就能绕过规则再删除。新回复记在写入者名下，不采信注释里自称的作者。
 * `altered` 表示目标文本里还有没保存的改动，供回执说明。
 */
export function admitWrittenAnnotationChanges(
  writer: MarkdownAnnotationWriter,
  existing: MarkdownAnnotation,
  target: MarkdownAnnotation,
): { readonly annotation: MarkdownAnnotation; readonly altered: boolean } {
  const actor = readMarkdownAnnotationAuthor(writer);
  const targetReplies = new Map(target.replies.map(reply => [reply.id, reply]));
  const existingIds = new Set(existing.replies.map(reply => reply.id));

  const content = canEditComment(actor, authored(existing)) ? target.content : existing.content;
  const kept = existing.replies.flatMap(reply => {
    const written = targetReplies.get(reply.id);
    if (!written) return canDeleteReply(actor, authored(reply)) ? [] : [reply];
    return written.content !== reply.content && canEditComment(actor, authored(reply))
      ? [{ ...reply, content: written.content }]
      : [reply];
  });
  const signNewReply = (reply: MarkdownAnnotationReply) => existingIds.has(reply.id) ? reply : { ...reply, ...writer };
  const replies = [...kept, ...target.replies.filter(reply => !existingIds.has(reply.id)).map(signNewReply)];

  const changed = content !== existing.content || JSON.stringify(replies) !== JSON.stringify(existing.replies);
  const annotation = changed ? { ...existing, content, replies, updatedAt: target.updatedAt } : existing;
  const requested = { ...target, replies: target.replies.map(signNewReply) };
  return { annotation, altered: JSON.stringify(annotation) !== JSON.stringify(requested) };
}
