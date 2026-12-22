import type { EditUserMessageCommand, UserMessageContent } from '../definitions/userMessageContent';
import { filterMentionedAgentsInText } from '../features/user-agents';

export type RerunUserMessageInput =
  | { readonly action: 'edit'; readonly command: EditUserMessageCommand }
  | { readonly action: 'regenerate' };

/**
 * 计算编辑重发 / 重新生成时真正提交的用户消息内容。
 * 编辑框是纯文本：保存时点名名单只保留正文里还能用 `splitMentionText` 对上的；重新生成原样保留。
 */
export function buildRerunUserMessageContent(
  originalContent: UserMessageContent,
  request: RerunUserMessageInput,
): UserMessageContent {
  if (request.action === 'regenerate') {
    return originalContent;
  }
  const remainingMentions = filterMentionedAgentsInText(
    request.command.text,
    originalContent.mentionedAgents,
  );
  return {
    text: request.command.text,
    ...(originalContent.userQuote ? { userQuote: originalContent.userQuote } : {}),
    ...(originalContent.attachments ? { attachments: originalContent.attachments } : {}),
    ...(remainingMentions ? { mentionedAgents: remainingMentions } : {}),
  };
}
