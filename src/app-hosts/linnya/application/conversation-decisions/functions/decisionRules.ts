import type {
  DecisionAnswer, DecisionCard, DecisionImageRef, DecisionMaterial, DecisionResponsible, PendingDecision,
} from '@app/schemas/conversation-decisions';
import type { ConversationDelegation } from '@app/schemas/conversation-delegations';
import type { ConversationDeliveryState } from '../../conversation-delivery/definitions/conversationDelivery';
import type { DecisionMaterialInspection, StoredDecision } from '../definitions/conversationDecisions';

/** 一张卡只收一份答复，所以送达编号由卡片编号得出，不另存。 */
const ANSWER_PREFIX = 'decision-answer:';

export function decisionDeliveryId(decisionId: string): string {
  return `${ANSWER_PREFIX}${decisionId}`;
}

export function decisionIdFromDelivery(deliveryId: string): string | null {
  return deliveryId.startsWith(ANSWER_PREFIX) ? deliveryId.slice(ANSWER_PREFIX.length) : null;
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

/** 跨对话权限随派活关系和卡片责任一起消失，不能仅凭过去派过活查看历史。 */
export function canManageDecision(
  caller: { readonly conversationId: string; readonly isLeadRun: boolean },
  decision: StoredDecision,
  delegation: ConversationDelegation | null,
  isLeadReachable: (delegation: ConversationDelegation) => boolean,
): boolean {
  return caller.isLeadRun && decision.status === 'open' && delegation !== null
    && delegation.lead_conversation_id === caller.conversationId && delegation.project_id === decision.projectId
    && resolveDecisionResponsible(decision, delegation, isLeadReachable) === 'lead';
}

export function projectPendingDecision(decision: StoredDecision): PendingDecision {
  const { proposal, forward } = decision;
  return {
    id: decision.id, conversation_id: decision.conversationId, project_id: decision.projectId,
    run_id: decision.runId, created_at: decision.createdAt, status: 'open', responsible: 'user',
    title: proposal.title,
    recommended_label: proposal.options.find(option => option.id === proposal.recommended_option_id)?.label ?? null,
    forward: forward && { conversation_id: forward.conversation_id, forwarded_at: forward.forwarded_at },
  };
}

/** 没有登记或已取消的答复不会再送到，按失败说，不能一直显示“等待送达”。 */
function projectDelivery(state: ConversationDeliveryState | undefined): DecisionAnswer['delivery'] {
  if (state?.state === 'pending' || state?.state === 'delivered') return state.state;
  return 'failed';
}

export function projectDecisionCard(input: {
  readonly decision: StoredDecision;
  readonly responsible: DecisionResponsible;
  readonly materials: DecisionMaterialInspection;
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
    material_states: input.materials.states,
    materials_revision: input.materials.revision,
    replaced_by: decision.replacedBy,
    forward: decision.forward,
    answer: decision.answer && { ...decision.answer, delivery: projectDelivery(input.delivery) },
  };
}

export function findDecisionImages(materials: readonly DecisionMaterial[], sha256: string): DecisionImageRef[] {
  return materials
    .flatMap(material => material.kind === 'image' ? [material.image]
      : material.kind === 'comparison' ? [material.before, material.after] : [])
    .filter(image => image.sha256 === sha256);
}
