import { ConversationHostNotificationMetadataSchema } from '@app/schemas';
import type { SSEContextInjectionEvent } from '@linnlabs/linnkit/contracts';
import { appendMessage } from '../helpers/messageAccess';
import type { MessageProjectionState, ProjectionResult } from '../state';

/** 通知保留事件身份与当前轮次，不能走用户输入的草稿确认或分轮逻辑。 */
export function projectHostNotification(state: MessageProjectionState, event: SSEContextInjectionEvent): ProjectionResult {
  appendMessage(state, {
    id: event.id,
    role: 'system',
    type: event.type,
    content: event.content,
    timestamp: event.timestamp,
    metadata: ConversationHostNotificationMetadataSchema.parse({
      source: event.source,
      delivery: event.delivery,
      fence_kind: event.fence_kind,
      turn_id: event.turn_id,
      run_id: event.run_id,
    }),
  });
  return { success: true, messageId: event.id, newState: state };
}
