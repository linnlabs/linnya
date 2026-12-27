import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';

/** 卡片显示在哪：提出它的对话、收到转交的对话，或工作台。 */
export type DecisionCardPlacement = 'origin' | 'lead' | 'workbench';

export function resolveDecisionPlacement(card: DecisionCard, conversationId: string): DecisionCardPlacement {
  return card.conversation_id === conversationId ? 'origin' : 'lead';
}

export function resolveDecisionStatusKey(card: DecisionCard, placement: DecisionCardPlacement): ConversationMessageKey | null {
  switch (card.status) {
    case 'answered': return 'conversation.decision.status.answered';
    case 'withdrawn': return 'conversation.decision.status.withdrawn';
    case 'replaced': return 'conversation.decision.status.replaced';
    case 'open':
      if (card.responsible === 'lead') return 'conversation.decision.status.leadFirst';
      // 总览已标明“等你选择”，仅省掉相同的提示，撤回或已选定等状态仍要显示。
      if (placement === 'workbench') return null;
      return placement === 'lead'
        ? 'conversation.decision.status.needsYouForwarded' : 'conversation.decision.status.needsYou';
  }
}

/** 选定、送达、执行是三件事：这里说送没送到，以及原对话此刻在不在工作。外部 Agent 要自己来读，没读之前告诉用户怎么让它继续。 */
export function resolveDecisionDeliveryKey(
  card: Pick<DecisionCard, 'external_sender'>,
  answer: NonNullable<DecisionCard['answer']>,
  working: boolean,
): ConversationMessageKey {
  if (card.external_sender) {
    return answer.delivery === 'delivered'
      ? 'conversation.decision.delivery.externalRead' : 'conversation.decision.delivery.externalPending';
  }
  switch (answer.delivery) {
    case 'failed': return 'conversation.decision.delivery.failed';
    case 'delivered':
      return working ? 'conversation.decision.delivery.deliveredWorking' : 'conversation.decision.delivery.delivered';
    case 'pending':
      if (!working) return 'conversation.decision.delivery.pending';
      return answer.answered_by === 'user'
        ? 'conversation.decision.delivery.pendingWorking' : 'conversation.decision.delivery.pendingWorkingLead';
  }
}
