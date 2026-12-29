import { useMessageWindowStore } from '../store/messageWindowStore';
import { loadTail } from './messageWindowLoader';
import { readConversationLiveMessages } from './readConversationLiveMessages';

/**
 * 暂停、恢复或取消运行时，以 Host 已确认的尾页核对当前可见窗口。
 *
 * message window 是单活跃窗口。若用户已经切到其它会话，旧会话不能抢占当前窗口；
 * 回切时 history loader 会走正常 tail 读取。仍在当前窗口时必须显式 reload，不能依赖
 * 已终止的 SSE 恰好送达最后一批 tool_output / run_status。
 */
export async function reconcileTerminalConversationWindow(
  conversationId: string,
): Promise<void> {
  const store = useMessageWindowStore();
  if (store.conversationId !== conversationId) return;
  // 恢复后可能刚挂载回答就收到终态。核对同一尾页时保留画布，让这次入场自然结束。
  const mode = store.isReady && !store.hasMoreAfter ? 'reconcile' : 'tail';
  await loadTail(conversationId, { mode }, {
    store,
    readLiveMessages: readConversationLiveMessages,
  });
}
