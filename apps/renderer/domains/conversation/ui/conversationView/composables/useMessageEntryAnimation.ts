import { watch, type ComputedRef } from 'vue';
import type { MessageEntryAnimationPort } from '../../../definitions/messageEntryAnimation';
import type { ConversationContentPhase } from '../../../functions/conversationContentPhase';
import type { Conversation } from '../../../types';
import { createMessageEntryAnimationLedger } from '../logic/messageEntryAnimationLedger';

export function useMessageEntryAnimation(params: {
  isActive: () => boolean;
  contentPhase: ComputedRef<ConversationContentPhase>;
  conversation: () => Pick<Conversation, 'id' | 'messages'> | null;
}): MessageEntryAnimationPort {
  const ledger = createMessageEntryAnimationLedger();

  // 只比较实时投影。打开历史、翻页和展开过程都会向合成列表补入旧 ID。
  // 隐藏或回放期间断开观察，恢复时以当时已有的消息为起点。
  watch(
    () => {
      const phase = params.contentPhase.value;
      if (!params.isActive() || (phase !== 'ready-empty' && phase !== 'ready')) return null;
      const conversation = params.conversation();
      return conversation && { id: conversation.id, messages: conversation.messages };
    },
    current => {
      if (current) ledger.sync(current.id, current.messages);
      else ledger.reset();
    },
    { immediate: true },
  );

  return ledger;
}
