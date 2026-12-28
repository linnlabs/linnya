import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas';
import { describeCommentAnchor, describeCommentLabel } from 'src/domains/comments';
import { escapeMarkup, wrapTag } from '../../../context/agent/fenceMarkup';
import type { CommentAgentRunRecord } from '../definitions/commentAgentRunStore';
import type { CommentedDocument } from '../definitions/commentAgentRunPorts';

// 回复挨着原文显示，改动在正文里看得到；编辑器也没有行号，行号只在 Agent 读到的文本里有。
const REPLY_PLACE = 'The user reads a reply beside the commented text and already sees your changes in the document, '
  + 'so say what you changed or decided without repeating the new text or citing line numbers.';

const REPLY_BY_HOST = 'The user handed you the comment below. Do what the discussion asks, and use your usual tools if the document '
  + 'needs to change. Your final answer is posted as the reply to this comment, so answer the user directly and do not post a reply yourself. '
  + REPLY_PLACE;

const REPLY_BY_AGENT = 'The user handed you the comments below. Do what each discussion asks, and use your usual tools if the document '
  + 'needs to change. Reply to every comment separately with: linnya comments reply "<document path>" <thread id> --text "<reply>". '
  + `A comment without a reply is shown to the user as unanswered. ${REPLY_PLACE}`;

function formatThread(
  thread: DocumentCommentThread,
  document: CommentedDocument,
  formatAuthor: (author: DocumentCommentAuthor) => string,
): string {
  const { target } = thread;
  const comments = [thread, ...thread.replies].map(comment =>
    wrapTag('comment', escapeMarkup(comment.body), { from: formatAuthor(comment.author) }));
  return wrapTag('thread', [
    ...(target.excerpt === null ? [] : [wrapTag('original_text', escapeMarkup(target.excerpt))]),
    ...comments,
  ].join('\n'), {
    id: thread.id,
    part: document.describePart(target.part),
    place: describeCommentLabel(target.label),
    // 只在对不上时说；内容已删除的照样交给 Agent，由它按讨论判断。
    state: describeCommentAnchor(thread.anchor),
  });
}

/** 文档在哪、每条讨论说的是哪里和到目前为止说了什么。不冒充用户说的话，用户消息另发。 */
export function formatDocumentCommentsFence(input: {
  readonly document: CommentedDocument;
  readonly threads: readonly DocumentCommentThread[];
  readonly replyBy: CommentAgentRunRecord['replyBy'];
  readonly formatAuthor: (author: DocumentCommentAuthor) => string;
}): string {
  return [
    escapeMarkup(input.replyBy === 'host' ? REPLY_BY_HOST : REPLY_BY_AGENT),
    wrapTag('document', '', { path: input.document.path }),
    ...input.threads.map(thread => formatThread(thread, input.document, input.formatAuthor)),
  ].join('\n');
}
