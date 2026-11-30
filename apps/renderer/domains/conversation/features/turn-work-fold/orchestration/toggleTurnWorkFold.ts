import { readConversationLiveMessages, reloadWindowScope } from '../../../message-window';
import { useTurnWorkFoldStore } from '../store/turnWorkFoldStore';

/**
 * 点开或收起一轮的过程。
 *
 * 历史窗口按收起的轮次读取，收起的过程行并不在窗口里：先记下用户的选择，
 * 再让窗口按新的范围重读当前这一段。点开后过程行进入窗口，收起后它们让出窗口容量。
 */
export async function toggleTurnWorkFold(conversationId: string, rootUserMessageId: string): Promise<void> {
  const store = useTurnWorkFoldStore();
  store.setExpanded(conversationId, rootUserMessageId, !store.isExpanded(conversationId, rootUserMessageId));
  await reloadWindowScope(conversationId, { readLiveMessages: readConversationLiveMessages });
}
