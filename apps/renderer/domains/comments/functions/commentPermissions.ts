import type {
  DocumentCommentAuthor,
  DocumentCommentReply,
  DocumentCommentThread,
} from '@app/schemas';
import type { CommentActionMenuKind } from '../definitions/commentUi';

/** 界面侧默认执行者为用户本人；权限展示与 Core 评论规则保持一致，后端仍会再次校验。 */
export const DEFAULT_UI_COMMENT_ACTOR: DocumentCommentAuthor = { kind: 'user' };

/**
 * 判断两个作者是否属于同一身份：
 * - user 与 user 相同；
 * - agent 按 agentId 比对，默认 Agent 的 agentId 为 null 时再比名字；
 * - external 按自报名字比对，未报名字（null）认不出是谁，不能视为同一人。
 */
export function isSameCommentAuthor(
  left: DocumentCommentAuthor,
  right: DocumentCommentAuthor,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'user') return true;
  if (left.kind === 'agent' && right.kind === 'agent') {
    if (left.agentId !== null || right.agentId !== null) {
      return left.agentId === right.agentId;
    }
    return left.name === right.name;
  }
  if (left.kind === 'external' && right.kind === 'external') {
    if (left.name === null || right.name === null) return false;
    return left.name === right.name;
  }
  return false;
}

/** 任何角色都只能修改自己写的评论。 */
export function canEditComment(
  comment: Pick<DocumentCommentReply, 'author'>,
  actor: DocumentCommentAuthor = DEFAULT_UI_COMMENT_ACTOR,
): boolean {
  return isSameCommentAuthor(comment.author, actor);
}

/**
 * 谁能删除某条评论：
 * - 用户可以删除任意讨论或回复；
 * - Agent 与外部调用方只能删除自己的回复；删除整条讨论时须由自己发起且没有其他人的回复。
 */
export function canDeleteComment(
  thread: Pick<DocumentCommentThread, 'id' | 'author' | 'replies'>,
  commentId: string,
  actor: DocumentCommentAuthor = DEFAULT_UI_COMMENT_ACTOR,
): boolean {
  if (actor.kind === 'user') return true;
  if (commentId === thread.id) {
    if (!isSameCommentAuthor(thread.author, actor)) return false;
    return thread.replies.every(reply => isSameCommentAuthor(reply.author, actor));
  }
  const reply = thread.replies.find(item => item.id === commentId);
  if (!reply) return false;
  return isSameCommentAuthor(reply.author, actor);
}

/** 只有用户能标为已解决或重新打开；Agent 处理完只回复，由用户确认收起。 */
export function canResolveThread(
  actor: DocumentCommentAuthor = DEFAULT_UI_COMMENT_ACTOR,
): boolean {
  return actor.kind === 'user';
}

/** 未解决的讨论允许回复，已解决的讨论只读（重新打开后才能继续回复）。 */
export function canReplyToThread(
  thread: Pick<DocumentCommentThread, 'resolvedAt'>,
): boolean {
  return thread.resolvedAt === null;
}

/** 返回某条评论（首条或回复）在“更多”菜单里可见的操作项顺序。 */
export function listCommentMenuActions(
  thread: Pick<DocumentCommentThread, 'id' | 'author' | 'replies'>,
  comment: Pick<DocumentCommentReply, 'id' | 'author'>,
  actor: DocumentCommentAuthor = DEFAULT_UI_COMMENT_ACTOR,
): readonly CommentActionMenuKind[] {
  const actions: CommentActionMenuKind[] = [];
  if (canEditComment(comment, actor)) actions.push('edit');
  if (canDeleteComment(thread, comment.id, actor)) actions.push('delete');
  return actions;
}
