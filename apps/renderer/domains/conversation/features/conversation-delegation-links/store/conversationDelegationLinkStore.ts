import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import type { ConversationDelegationLinkList } from '@app/schemas/conversation-delegations';

/** 被派对话 → 派它的对话。派它的对话删除后 Host 不再给出这条关系，被派对话就是普通一段。 */
export const useConversationDelegationLinkStore = defineStore('conversation-delegation-links', () => {
  const leadByConversation = shallowRef<ReadonlyMap<string, string>>(new Map());

  function replace(list: ConversationDelegationLinkList): void {
    leadByConversation.value = new Map(list.links.map(link => [link.conversation_id, link.lead_conversation_id]));
  }

  return { leadByConversation, replace };
});
