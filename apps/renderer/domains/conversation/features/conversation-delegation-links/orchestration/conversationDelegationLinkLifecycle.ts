import { subscribeConversationActivityChanged } from '../../conversation-activity';
import { readConversationDelegationLinks } from '../infrastructure/conversationDelegationGateway';
import { useConversationDelegationLinkStore } from '../store/conversationDelegationLinkStore';

let latestRead = 0;

async function refreshConversationDelegationLinks(): Promise<void> {
  const read = ++latestRead;
  try {
    const links = await readConversationDelegationLinks();
    // 连着来的两次读取可能乱序返回，只用最后发起的那次。
    if (read === latestRead) useConversationDelegationLinkStore().replace(links);
  } catch (error: unknown) {
    // 读不到时保留上一份：侧栏最多是没折叠，对话都还在。
    console.warn('[ConversationDelegation] 读取派活关系失败', error instanceof Error ? error.message : error);
  }
}

/** 派活一定会开始一次运行，所以跟着运行状态的失效信号重读即可，不需要另一条通知。 */
export function startConversationDelegationLinkLifecycle(): () => void {
  const unsubscribe = subscribeConversationActivityChanged(() => void refreshConversationDelegationLinks());
  void refreshConversationDelegationLinks();
  return unsubscribe;
}
