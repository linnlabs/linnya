import type { DocumentCommentReply, DocumentCommentThread } from '@app/schemas';
import type { CommentActionMenuKind } from '../definitions/commentUi';

/**
 * 界面侧的操作者始终为用户本人，完整权限校验由后端统一执行。
 * 界面只需投影三条规则：自己写的能改、都能删、已解决的不能回复（所有讨论都可标为已解决或重新打开）。
 */
export function canEditComment(comment: Pick<DocumentCommentReply, 'author'>): boolean {
  return comment.author.kind === 'user';
}

export function canDeleteComment(): boolean {
  return true;
}

export function canReplyToThread(thread: Pick<DocumentCommentThread, 'resolvedAt'>): boolean {
  return thread.resolvedAt === null;
}

/** 返回评论在“更多”菜单里可见的操作项顺序。 */
export function listCommentMenuActions(
  comment: Pick<DocumentCommentReply, 'author'>,
): readonly CommentActionMenuKind[] {
  return canEditComment(comment) ? ['edit', 'delete'] : ['delete'];
}
