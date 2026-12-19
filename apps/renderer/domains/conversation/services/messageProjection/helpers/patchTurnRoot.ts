import {
  ConversationHostNotificationMetadataSchema,
  ConversationUserMessageMetadataSchema,
  readOpeningNotificationId,
  type ConversationUserMessagePayload,
} from '@app/schemas';
import type { MessageProjectionState } from '../state';
import { updateMessage } from './messageAccess';

/**
 * 把本轮的用量或结算写到开启这一轮的消息上：用户消息，或叫醒运行的系统提醒。
 * 写在哪一条由 Host 随事件带来，这里不按消息位置猜测；两者都没有的运行（辅助运行）不写。
 */
export function patchTurnRoot(
  state: MessageProjectionState,
  event: { readonly user_message_id?: string; readonly metadata?: Readonly<Record<string, unknown>> },
  patch: Pick<ConversationUserMessagePayload, 'agent_work' | 'context_usage'>,
): void {
  const rootMessageId = event.user_message_id || readOpeningNotificationId(event);
  if (!rootMessageId) return;
  updateMessage(state, rootMessageId, (message) => {
    if (message.type === 'user_input') {
      message.metadata = ConversationUserMessageMetadataSchema.parse({ ...(message.metadata ?? {}), ...patch });
    } else if (message.type === 'context_injection') {
      message.metadata = ConversationHostNotificationMetadataSchema.parse({ ...message.metadata, ...patch });
    }
  });
}
