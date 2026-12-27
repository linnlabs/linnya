import type { BaseMessage } from '../../../types';
import type { MessageProjectionState, ProjectionResult } from '../state';
import { appendMessage } from '../helpers/messageAccess';
import { mapRuntimeAttachmentsToConversation } from '../../../functions/runtimeAttachments';
import type { SSEUserInputEvent, UserInputEvent } from '@linnlabs/linnkit/contracts';
import { ConversationUserMessageMetadataSchema } from '@app/schemas';

/**
 * @description
 * 使用事实 ID 投影用户输入。首问由 Host 接纳回执确认，补充输入由 Runtime SSE 送达。
 */
export function projectUserInputEvent(
  state: MessageProjectionState,
  event: UserInputEvent | SSEUserInputEvent,
): ProjectionResult {
  const attachments = 'attachments' in event ? mapRuntimeAttachmentsToConversation(event.attachments) : undefined;
  const rawContent = 'raw_content' in event ? event.raw_content : undefined;
  const userMessage: BaseMessage = {
    id: event.id,
    role: 'user',
    type: 'user_input',
    // 后端 user_input.content 是给模型回放的完整上下文块；前端气泡只展示用户原文。
    content: rawContent ?? event.content,
    ...(attachments ? { attachments } : {}),
    timestamp: event.timestamp,
    metadata: ConversationUserMessageMetadataSchema.parse({
      user_quote: event.metadata?.user_quote,
      mentioned_agents: event.metadata?.mentioned_agents,
      activity: event.metadata?.activity,
      extension: event.metadata?.extension,
      sender: event.metadata?.sender,
      delivery: event.delivery,
      ui: event.metadata?.ui,
      turn_id: event.turn_id,
      ...(event.run_id ? { run_id: event.run_id } : {}),
    }),
  };

  appendMessage(state, userMessage);

  return {
    success: true,
    messageId: userMessage.id,
    newState: state,
  };
}
