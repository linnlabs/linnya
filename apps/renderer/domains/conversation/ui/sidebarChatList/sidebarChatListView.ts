import type { ConversationListItem } from '../../history/services/historyApiService';
import type { ConversationMessageResolver } from '../../definitions/conversationMessages';

export const collapsedConversationCount = 5;

export function filterSidebarConversations(
  conversations: ConversationListItem[],
  normalizedSearchQuery: string,
  conversationMessage: ConversationMessageResolver,
): ConversationListItem[] {
  if (!normalizedSearchQuery) return conversations;

  return conversations.filter(conversation => (
    (conversation.title || conversationMessage('conversation.sidebar.untitled'))
      .toLowerCase()
      .includes(normalizedSearchQuery)
  ));
}

export function getVisibleSidebarConversations(
  conversations: ConversationListItem[],
  options: {
    bypassCollapse: boolean;
    expanded: boolean;
    /** 正打开的对话折在它下面：排在后面也要列出，否则整组都看不到。 */
    activeLeadId: string | null;
  },
): ConversationListItem[] {
  if (options.bypassCollapse || options.expanded) return conversations;
  return conversations.filter((conversation, index) => (
    index < collapsedConversationCount || conversation.conversation_id === options.activeLeadId
  ));
}

export function shouldShowSidebarExpandControl(
  conversationCount: number,
  options: { bypassCollapse: boolean; expanded: boolean },
): boolean {
  return !options.bypassCollapse
    && !options.expanded
    && conversationCount > collapsedConversationCount;
}

export function shouldShowSidebarCollapseControl(
  conversationCount: number,
  options: { bypassCollapse: boolean; expanded: boolean },
): boolean {
  return !options.bypassCollapse
    && options.expanded
    && conversationCount > collapsedConversationCount;
}
