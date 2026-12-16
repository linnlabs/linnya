import type { ConversationControlMessagesRequest, ConversationControlStatusRequest } from '@app/schemas';
import { RequestTimeout, type ConversationControlClient } from '../definitions/cli';

/** 只重查已提交操作的状态与消息。单次响应慢不能说明 App 已退出，也不能据此重新执行工具。 */
export async function* pollConversation(options: {
  client: ConversationControlClient;
  request: ConversationControlStatusRequest | ConversationControlMessagesRequest;
  deadline: number;
  intervalMs: number;
  now: () => number;
  sleep: (durationMs: number) => Promise<void>;
}) {
  const remaining = () => options.deadline - options.now();
  for (let remainingMs = remaining(); remainingMs > 0; remainingMs = remaining()) {
    try {
      yield await options.client.execute(options.request, { remainingMs });
    } catch (error) {
      if (!(error instanceof RequestTimeout)) throw error;
    }
    const delay = Math.min(options.intervalMs, remaining());
    if (delay > 0) await options.sleep(delay);
  }
}
