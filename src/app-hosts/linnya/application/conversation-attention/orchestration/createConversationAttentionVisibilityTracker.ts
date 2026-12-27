import type {
  ConversationAttentionVisibilityState,
  ConversationAttentionVisibilityTracker,
} from '../definitions/conversationAttention';

/**
 * 跟踪各窗口当前的焦点和用户实际可见的对话。
 * 只要任意一个已聚焦窗口正在显示该对话，就认为用户正在看它；窗口失焦、最小化、切走或关闭后自动不再抑制通知。
 */
export function createConversationAttentionVisibilityTracker(): ConversationAttentionVisibilityTracker {
  const sessions = new Map<string, ConversationAttentionVisibilityState>();
  return {
    report(sessionKey: string, state: ConversationAttentionVisibilityState): void {
      sessions.set(sessionKey, state);
    },
    remove(sessionKey: string): void {
      sessions.delete(sessionKey);
    },
    isConversationVisible(conversationId: string): boolean {
      for (const state of sessions.values()) {
        if (state.windowFocused && state.visibleConversationId === conversationId) {
          return true;
        }
      }
      return false;
    },
  };
}
