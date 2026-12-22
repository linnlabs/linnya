import type { MarkdownAnnotation } from '@app/schemas';

/** 用户写的批注归用户处置，文件写入只能追加回复和切换状态。 */
export function isUserAnnotation(annotation: MarkdownAnnotation): boolean {
  return annotation.meta.source === 'manual';
}

/**
 * 从目标文本里的用户批注中只取允许的变化：追加的回复与状态。
 * 原文、作者、来源、时间和已有回复都以文档为准；来源也不能放开，否则改掉来源就能绕过保护再删除。
 */
export function admitUserAnnotationChanges(
  existing: MarkdownAnnotation,
  target: MarkdownAnnotation,
): MarkdownAnnotation {
  const replyIds = new Set(existing.replies.map(reply => reply.id));
  const addedReplies = target.replies.filter(reply => !replyIds.has(reply.id));
  const stateChanged = target.state !== existing.state;
  if (addedReplies.length === 0 && !stateChanged) return existing;
  return {
    ...existing,
    replies: [...existing.replies, ...addedReplies],
    updatedAt: target.updatedAt,
    ...(stateChanged ? { state: target.state, resolvedAt: target.resolvedAt } : {}),
  };
}
