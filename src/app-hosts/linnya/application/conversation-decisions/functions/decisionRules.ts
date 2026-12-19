import type {
  DecisionAnswer, DecisionCard, DecisionImageRef, DecisionMaterial, DecisionMaterialState, DecisionResponsible,
} from '@app/schemas/conversation-decisions';
import type { ConversationDelegation } from '@app/schemas/conversation-delegations';
import type { ConversationDeliveryState } from '../../conversation-delivery/definitions/conversationDelivery';
import type { StoredDecision } from '../definitions/conversationDecisions';

/** 一张卡只收一份答复，所以送达编号由卡片编号得出，不另存。 */
export function decisionDeliveryId(decisionId: string): string {
  return `decision-answer:${decisionId}`;
}

/** 被派对话的卡先归主控；主控转交过，或已经不能处理时归用户。责任不落库，主控被删后自然回到用户。 */
export function resolveDecisionResponsible(
  decision: Pick<StoredDecision, 'forward'>,
  delegation: ConversationDelegation | null,
  isLeadReachable: (delegation: ConversationDelegation) => boolean,
): DecisionResponsible {
  if (!delegation || decision.forward) return 'user';
  return isLeadReachable(delegation) ? 'lead' : 'user';
}

/** 材料变了或看不到了，都要让人先知道再选。 */
export function hasStaleMaterials(states: readonly DecisionMaterialState[]): boolean {
  return states.some(state => state !== 'current');
}

/** 没有登记或已取消的答复不会再送到，按失败说，不能一直显示“等待送达”。 */
function projectDelivery(state: ConversationDeliveryState | undefined): DecisionAnswer['delivery'] {
  if (state?.state === 'pending' || state?.state === 'delivered') return state.state;
  return 'failed';
}

export function projectDecisionCard(input: {
  readonly decision: StoredDecision;
  readonly responsible: DecisionResponsible;
  readonly materialStates: readonly DecisionMaterialState[];
  readonly delivery: ConversationDeliveryState | undefined;
}): DecisionCard {
  const { decision } = input;
  return {
    id: decision.id,
    conversation_id: decision.conversationId,
    project_id: decision.projectId,
    run_id: decision.runId,
    created_at: decision.createdAt,
    status: decision.status,
    responsible: input.responsible,
    proposal: decision.proposal,
    material_states: [...input.materialStates],
    replaced_by: decision.replacedBy,
    forward: decision.forward,
    answer: decision.answer && { ...decision.answer, delivery: projectDelivery(input.delivery) },
  };
}

export function findDecisionImage(materials: readonly DecisionMaterial[], sha256: string): DecisionImageRef | undefined {
  return materials
    .flatMap(material => material.kind === 'image' ? [material.image]
      : material.kind === 'comparison' ? [material.before, material.after] : [])
    .find(image => image.sha256 === sha256);
}
