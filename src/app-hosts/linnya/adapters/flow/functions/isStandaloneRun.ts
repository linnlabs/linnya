import type { ConversationNextRequest } from '@app/schemas';

/** 带真实对话的辅助任务仍归原对话管理。只有独立、不写历史的调用随请求连接结束。 */
export function isStandaloneRun(request: ConversationNextRequest, persist: boolean | undefined): boolean {
  return persist === false && !request.conversation_id;
}
