import type { ConversationAttentionNotification } from '@app/schemas/conversation-attention';
import type { DesktopNoticeText } from '../../desktop-notice/createDesktopNoticeDelivery';

function formatSourceSuffix(notification: ConversationAttentionNotification, chinese: boolean): string {
  switch (notification.source.kind) {
    case 'user':
      return '';
    case 'external': {
      const who = notification.source.sender.name ?? 'Linnya CLI';
      return chinese ? `（${who} 发起）` : ` (started by ${who})`;
    }
    case 'delegated':
      return chinese ? '（派出的对话）' : ' (delegated)';
    case 'scheduled':
      return chinese ? '（定时任务）' : ' (scheduled task)';
  }
}

function joinEnglishParts(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

function describeWaitingMatter(notification: ConversationAttentionNotification, chinese: boolean): string {
  const { approval, answer, decision } = notification.counts;
  const activeKinds = Number(approval > 0) + Number(answer > 0) + Number(decision > 0);
  if (activeKinds === 1) {
    if (approval > 0) {
      if (approval === 1) return chinese ? '等待你批准命令' : 'is awaiting your command approval';
      return chinese ? `有 ${approval} 条命令等待批准` : `has ${approval} commands awaiting approval`;
    }
    if (answer > 0) {
      return chinese ? '等待你回答提问' : 'is awaiting your answer';
    }
    if (decision === 1 && notification.decision_title) {
      return chinese
        ? `等待你处理决策“${notification.decision_title}”`
        : `is awaiting your decision on "${notification.decision_title}"`;
    }
    return chinese
      ? `有 ${decision} 项决策等待处理`
      : `has ${decision} ${decision === 1 ? 'decision' : 'decisions'} awaiting you`;
  }

  const parts: string[] = [];
  if (approval > 0) {
    parts.push(chinese
      ? (approval === 1 ? '批准命令' : `批准 ${approval} 条命令`)
      : (approval === 1 ? 'command approval' : `${approval} command approvals`));
  }
  if (answer > 0) {
    parts.push(chinese ? '回答提问' : 'your answer');
  }
  if (decision > 0) {
    parts.push(chinese
      ? (decision === 1 ? '处理决策' : `处理 ${decision} 项决策`)
      : (decision === 1 ? 'a decision' : `${decision} decisions`));
  }
  return chinese
    ? `等待你${parts.join('、')}`
    : `is awaiting ${joinEnglishParts(parts)}`;
}

/**
 * 系统通知的文案：标题是对话名，正文用一句话说清哪个项目的什么事在等（不含命令原文），
 * 外部、被派、定时来源如实标注，本人来源不编造发件人。
 */
export function describeConversationAttentionNotice(
  event: ConversationAttentionNotification,
  chinese: boolean,
): DesktopNoticeText {
  const title = event.conversation_title?.trim() || (chinese ? '未命名对话' : 'Untitled conversation');
  const subject = event.project_name?.trim()
    ? (chinese ? `项目“${event.project_name.trim()}”` : `Project "${event.project_name.trim()}"`)
    : (chinese ? 'Linnya 助手' : 'Linnya Assistant');
  const matter = describeWaitingMatter(event, chinese);
  const sourceSuffix = formatSourceSuffix(event, chinese);
  return {
    title,
    body: chinese ? `${subject}${matter}${sourceSuffix}。` : `${subject} ${matter}${sourceSuffix}.`,
  };
}
