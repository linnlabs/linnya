import { loadBefore, type LoadBeforeResult } from '../../message-window/orchestration/messageWindowLoader';
import { readDefaultMessageWindowLimit } from '../../message-window/orchestration/messageWindowApi';
import { WINDOW_MAX_ROWS } from '../../message-window/definitions/messageWindow';
import { useMessageWindowStore } from '../../message-window/store/messageWindowStore';
import { readConversationLiveMessages } from '../../message-window/orchestration/readConversationLiveMessages';

export type HistoryWindowBeforeStatus = 'prepended' | 'reloaded' | 'preparing' | 'unavailable' | 'skipped';

type MessageWindowStore = ReturnType<typeof useMessageWindowStore>;

export interface HistoryWindowBeforeLoaderDeps {
  readonly store?: MessageWindowStore;
  readonly loadBefore?: (
    conversationId: string,
    cursor: number,
    options: { readonly limit?: number },
  ) => Promise<LoadBeforeResult>;
}

export interface HistoryWindowBeforeOptions {
  /**
   * 这次加载不能裁掉窗口尾部。过程收起后尾部（最终回答）就是用户正在看的内容；
   * 再加一页会超出窗口容量时就不加载了，用户展开过程后再往上滚才按平常的方式翻页。
   */
  readonly keepTail: boolean;
  readonly limit?: number;
}

export async function loadHistoryWindowBefore(
  conversationId: string,
  options: HistoryWindowBeforeOptions,
  deps: HistoryWindowBeforeLoaderDeps = {},
): Promise<HistoryWindowBeforeStatus> {
  const windowStore = deps.store ?? useMessageWindowStore();
  const limit = options.limit ?? readDefaultMessageWindowLimit();
  if (
    windowStore.conversationId !== conversationId
    || windowStore.status !== 'ready'
    || !windowStore.hasMoreBefore
    || windowStore.prevCursor === undefined
    || (options.keepTail && windowStore.rows.length + limit > WINDOW_MAX_ROWS)
  ) {
    return 'skipped';
  }

  const loadBeforeFn = deps.loadBefore ?? ((id, cursor, options) => loadBefore(
    id,
    cursor,
    options,
    { readLiveMessages: readConversationLiveMessages },
  ));
  const result = await loadBeforeFn(conversationId, windowStore.prevCursor, { limit });
  if (result === 'superseded') return 'skipped';
  if (result === 'prepended') return 'prepended';
  if (result === 'replaced') return 'reloaded';
  return result;
}
