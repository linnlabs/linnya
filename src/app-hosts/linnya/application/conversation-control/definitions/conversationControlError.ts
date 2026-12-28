import type { ConversationControlErrorCode } from '@app/schemas';

export class ConversationControlError extends Error {
  constructor(
    readonly code: ConversationControlErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ConversationControlError';
  }
}

/** 一段会话同时只有一个前台运行；正忙时调用方可以稍后重试。 */
export function conversationBusyError(conversationId: string): ConversationControlError {
  return new ConversationControlError(
    'conversation_busy',
    `Conversation ${conversationId} already has an active foreground run`,
    true,
  );
}
