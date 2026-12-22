import type { DocumentCommentAuthor } from '@app/schemas';
import type { StoredCommentThread } from '../definitions/commentStore';

interface AuthoredComment {
  readonly author: DocumentCommentAuthor;
}

/** 是不是同一个作者。对话编号不参与：同一个 Agent 换一次对话，仍能改自己写的。 */
function isOwnComment(actor: DocumentCommentAuthor, { author }: AuthoredComment): boolean {
  if (actor.kind === 'user') return author.kind === 'user';
  if (actor.kind === 'agent') {
    // 默认 Agent 没有编号，与同样没有编号的旧角色只能靠名字分开。
    return author.kind === 'agent' && author.agentId === actor.agentId
      && (actor.agentId !== null || author.name === actor.name);
  }
  // 外部调用方的名字是自报的，没报名字的认不出是不是同一个，按不是处理。
  return author.kind === 'external' && actor.name !== null && author.name === actor.name;
}

export function canEditComment(actor: DocumentCommentAuthor, comment: AuthoredComment): boolean {
  return isOwnComment(actor, comment);
}

export function canDeleteReply(actor: DocumentCommentAuthor, reply: AuthoredComment): boolean {
  return actor.kind === 'user' || isOwnComment(actor, reply);
}

/** 删掉整条讨论会带走里面的回复，所以有别人的回复时，除用户外都不能删。 */
export function canDeleteThread(actor: DocumentCommentAuthor, thread: StoredCommentThread): boolean {
  return actor.kind === 'user'
    || (isOwnComment(actor, thread) && thread.replies.every(reply => isOwnComment(actor, reply)));
}

/** 是否解决由用户判断：让 Agent 自己标，用户容易漏看它改了什么。 */
export function canResolveThread(actor: DocumentCommentAuthor): boolean {
  return actor.kind === 'user';
}

/** 撤回是界面上刚删除时给用户的一次机会。 */
export function canRestoreComment(actor: DocumentCommentAuthor): boolean {
  return actor.kind === 'user';
}
