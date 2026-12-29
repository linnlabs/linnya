import type { BaseMessage } from '../../../types';
import type { ConversationMessageId } from '@app/schemas';

function collectMessageIds(messages: readonly BaseMessage[]): Set<ConversationMessageId> {
  const ids = new Set<ConversationMessageId>();
  for (const message of messages) {
    ids.add(message.id);
  }
  return ids;
}

export function createMessageEntryAnimationLedger(): {
  sync: (conversationId: string, messages: readonly BaseMessage[]) => ReadonlySet<ConversationMessageId>;
  isPending: (messageId: ConversationMessageId) => boolean;
  consume: (messageId: ConversationMessageId) => ReadonlySet<ConversationMessageId>;
  reset: () => void;
} {
  let activeConversationId: string | null = null;
  let knownMessageIds = new Set<ConversationMessageId>();
  let pendingAnimationMessageIds = new Set<ConversationMessageId>();

  const reset = () => {
    activeConversationId = null;
    knownMessageIds = new Set<ConversationMessageId>();
    pendingAnimationMessageIds = new Set<ConversationMessageId>();
  };

  const sync = (conversationId: string, messages: readonly BaseMessage[]): ReadonlySet<ConversationMessageId> => {
    const nextMessageIds = collectMessageIds(messages);

    if (conversationId !== activeConversationId) {
      activeConversationId = conversationId;
      knownMessageIds = nextMessageIds;
      pendingAnimationMessageIds = new Set<ConversationMessageId>();
      return pendingAnimationMessageIds;
    }

    for (const pendingId of pendingAnimationMessageIds) {
      if (!nextMessageIds.has(pendingId)) {
        pendingAnimationMessageIds.delete(pendingId);
      }
    }

    for (const messageId of nextMessageIds) {
      if (!knownMessageIds.has(messageId)) {
        pendingAnimationMessageIds.add(messageId);
      }
    }

    knownMessageIds = nextMessageIds;
    return pendingAnimationMessageIds;
  };

  const consume = (messageId: ConversationMessageId): ReadonlySet<ConversationMessageId> => {
    pendingAnimationMessageIds.delete(messageId);
    return pendingAnimationMessageIds;
  };

  return {
    sync,
    isPending: messageId => pendingAnimationMessageIds.has(messageId),
    consume,
    reset,
  };
}
