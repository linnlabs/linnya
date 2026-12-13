import type { HostNotificationSummary } from '@app/schemas';
import type { MessageParams } from '@app/localization';
import { CONVERSATION_MESSAGE_FALLBACKS } from '../definitions/conversationMessageCatalog';
import type {
  ConversationMessageKey,
  ConversationMessageResolver,
} from '../definitions/conversationMessages';

export type ConversationRawMessageResolver = (
  key: string,
  fallback: string,
  params?: MessageParams,
) => string;

export function resolveConversationMessage(
  key: ConversationMessageKey,
  resolveMessage: ConversationRawMessageResolver,
  params?: MessageParams,
): string {
  return resolveMessage(key, CONVERSATION_MESSAGE_FALLBACKS[key], params);
}

export function createConversationMessageResolver(
  resolveMessage: ConversationRawMessageResolver,
): ConversationMessageResolver {
  return (key, params) => resolveConversationMessage(key, resolveMessage, params);
}

/** 插件停用后目录可能已注销，仍只显示通用通知名称，不能把 Agent 指令当成摘要。 */
export function resolveHostNotificationSummary(
  summary: HostNotificationSummary,
  resolveMessage: ConversationRawMessageResolver,
): string {
  const fallback = resolveConversationMessage('conversation.hostNotification', resolveMessage);
  const params = Object.fromEntries(Object.entries(summary.params).map(([name, value]) => [
    name, typeof value === 'object' ? resolveMessage(value.key, fallback) : value,
  ]));
  return resolveMessage(summary.key, fallback, params);
}
