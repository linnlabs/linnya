import type { DesktopAttention } from 'src/app-hosts/linnya/desktop-capabilities/features/conversation-attention-notification-rpc';
import { CONVERSATION_ATTENTION_NOTIFY_CHANNEL } from '@app/schemas/conversation-attention';
import { createDesktopNoticeDelivery } from '../desktop-notice/createDesktopNoticeDelivery';
import { describeConversationAttentionNotice } from './functions/describeConversationAttentionNotice';

export function createConversationAttentionDesktopNotifications() {
  return createDesktopNoticeDelivery<DesktopAttention>({
    channel: CONVERSATION_ATTENTION_NOTIFY_CHANNEL,
    systemOnly: event => event.kind === 'workbench_batch',
    describe: (event, chinese) => event.kind === 'workbench_batch' ? {
      title: chinese ? '请确认待处理清单' : 'Review pending items',
      body: chinese ? `请在 Linnya 窗口中核对并确认 ${event.count} 件事。` : `Review and confirm ${event.count} pending item(s) in Linnya.`,
    } : describeConversationAttentionNotice(event, chinese),
  });
}
