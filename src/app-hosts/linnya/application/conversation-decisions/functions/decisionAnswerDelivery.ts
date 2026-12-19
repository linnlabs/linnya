import type { DecisionProposal } from '@app/schemas/conversation-decisions';
import type { ConversationDeliveryInput } from '../../conversation-delivery/definitions/conversationDelivery';
import type { StoredDecision } from '../definitions/conversationDecisions';
import { decisionDeliveryId } from './decisionRules';

function optionLabel(proposal: DecisionProposal, id: string): string {
  return proposal.options.find(option => option.id === id)?.label ?? id;
}

/**
 * 送回原对话的答复。正文给模型看，和其他 Agent 协议文字一样不随界面语言切换。
 * 必须写明谁选的、选择不代表什么：模型容易把“同意方案”当成命令已批准或任务已验收。
 */
export function buildDecisionAnswerDelivery(
  decision: Pick<StoredDecision, 'id' | 'conversationId' | 'proposal'>,
  answer: NonNullable<StoredDecision['answer']>,
  materialsChanged: boolean,
): ConversationDeliveryInput {
  const option = decision.proposal.options.find(candidate => candidate.id === answer.option_id);
  const label = optionLabel(decision.proposal, answer.option_id);
  const by = answer.answered_by === 'user' ? '用户本人' : '派出本对话的主控 Agent（不是用户本人）';
  const content = [
    `决策卡 ${decision.id}「${decision.proposal.title}」已有答复。`,
    `选定：${label}（${answer.option_id}）${option?.detail ? `。提案中的说明：${option.detail}` : ''}`,
    ...(answer.note ? [`补充说明：${answer.note}`] : []),
    `决定人：${by}`,
    ...(materialsChanged ? ['提卡后有材料发生变化或无法打开，决定人知悉后仍作此选择。按卡片当时的方案执行前，请先核对材料现状。'] : []),
    '请按此决定继续。该答复只确定方案，不代表批准任何命令，也不代表任务通过验收；需要审批或验收的步骤仍按原有流程办理。',
  ].join('\n');
  return {
    id: decisionDeliveryId(decision.id),
    conversationId: decision.conversationId,
    source: 'decision_answer',
    timing: 'next_step',
    content,
    summary: {
      key: `conversation.decision.notice.${answer.answered_by}`,
      params: { title: decision.proposal.title, option: label },
    },
  };
}
