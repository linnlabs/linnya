/**
 * 对话里还有几件等用户处理的事。待办汇总在跨项目总览里，对话域只在删除前问一个数，
 * 由 app 层接上，两个领域互不引用。
 */
export interface ConversationNeedsPort {
  /** 删掉这些对话会一起带走的件数。读不到的来源不计，返回的是已知的部分。 */
  countNeeds(conversationIds: readonly string[]): number;
}

let registeredPort: ConversationNeedsPort | null = null;

export function registerConversationNeedsPort(port: ConversationNeedsPort): void {
  registeredPort = port;
}

export function getConversationNeedsPort(): ConversationNeedsPort {
  if (!registeredPort) {
    throw new Error('[conversationNeedsPort] port has not been registered');
  }
  return registeredPort;
}
