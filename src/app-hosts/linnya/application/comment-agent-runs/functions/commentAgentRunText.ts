import { DOCUMENT_COMMENT_BODY_MAX_LENGTH, type DocumentCommentThread } from '@app/schemas';
import { formatMessageTitle } from '../../conversation-control';

const TRUNCATED_NOTE = '\n\n内容较长，完整回答见对话';

/** 只交一条时，用户消息就是他在这条讨论里最后说的那句话；讨论里没有用户的话时用第一条评论。 */
export function readThreadRequest(thread: DocumentCommentThread): string {
  const spoken = [thread, ...thread.replies].filter(comment => comment.author.kind === 'user');
  return spoken[spoken.length - 1]?.body ?? thread.body;
}

export function formatCommentConversationTitle(
  documentName: string, threads: readonly DocumentCommentThread[], message: string,
): string {
  return `${documentName}：${threads.length === 1 ? formatMessageTitle(message) : `处理 ${threads.length} 条评论`}`;
}

/** 最终回答写成回复；没有可写的文字返回 null。 */
export function formatReplyBody(answer: string | null): string | null {
  const body = answer?.trim();
  if (!body) return null;
  if (body.length <= DOCUMENT_COMMENT_BODY_MAX_LENGTH) return body;
  // 上限按 UTF-16 长度算，截断处可能落在一个字的中间，去掉剩下的半个。
  const kept = body.slice(0, DOCUMENT_COMMENT_BODY_MAX_LENGTH - TRUNCATED_NOTE.length).replace(/[\uD800-\uDBFF]$/u, '');
  return `${kept.trimEnd()}${TRUNCATED_NOTE}`;
}
