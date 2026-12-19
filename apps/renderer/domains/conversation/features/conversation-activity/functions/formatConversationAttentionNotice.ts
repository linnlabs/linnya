import type { ConversationAttentionNotification } from '@app/schemas/conversation-attention';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';

function formatSource(
  notification: ConversationAttentionNotification,
  message: ConversationMessageResolver,
): string {
  switch (notification.source.kind) {
    case 'user':
      return '';
    case 'external':
      return message('conversation.attention.source.external', {
        who: notification.source.sender.name ?? 'Linnya CLI',
      });
    case 'delegated':
      return message('conversation.attention.source.delegated');
    case 'scheduled':
      return message('conversation.attention.source.scheduled');
  }
}

/**
 * 窗口在前台且用户在看别处时，把 Main 转来的对话等待或决策卡提醒变成一句应用内提示。
 * 说明项目、对话、在等什么与真实来源，不带命令原文。
 */
export function formatConversationAttentionNotice(
  notification: ConversationAttentionNotification,
  message: ConversationMessageResolver,
): string {
  const title = notification.conversation_title?.trim() || message('conversation.attention.untitled');
  const project = notification.project_name?.trim() || null;
  const subject = project
    ? message('conversation.attention.subject.project', { project, title })
    : message('conversation.attention.subject.conversation', { title });
  const source = formatSource(notification, message);

  const { approval, answer, decision } = notification.counts;
  const activeKinds = Number(approval > 0) + Number(answer > 0) + Number(decision > 0);
  if (activeKinds === 1) {
    if (approval > 0) {
      return approval === 1
        ? message('conversation.attention.awaitingApproval', { subject, source })
        : message('conversation.attention.awaitingApprovals', { subject, count: approval, source });
    }
    if (answer > 0) {
      return message('conversation.attention.awaitingAnswer', { subject, source });
    }
    if (decision === 1 && notification.decision_title) {
      return message('conversation.attention.pendingDecisionNamed', {
        subject,
        decisionTitle: notification.decision_title,
        source,
      });
    }
    return message('conversation.attention.pendingDecisions', { subject, count: decision, source });
  }

  const parts: string[] = [];
  if (approval > 0) {
    parts.push(approval === 1
      ? message('conversation.attention.part.approvalOne')
      : message('conversation.attention.part.approvalMany', { count: approval }));
  }
  if (answer > 0) {
    parts.push(message('conversation.attention.part.answer'));
  }
  if (decision > 0) {
    parts.push(decision === 1
      ? message('conversation.attention.part.decisionOne')
      : message('conversation.attention.part.decisionMany', { count: decision }));
  }
  return message('conversation.attention.merged', {
    subject,
    parts: parts.join(message('conversation.attention.partSeparator')),
    source,
  });
}
