import type { ConversationDeliveryInput } from '../../conversation-delivery/definitions/conversationDelivery';
import type { DelegationWakeTarget, ForegroundFact } from '../definitions/dispatch';
import { stoppedByLead } from './dispatchPolicy';

/** 同一次等待与终态是两件事。身份不含用户给的标题、正文或机器时间。 */
export function delegationWake(
  run: DelegationWakeTarget,
  lead: string,
  status: string,
  waitId: string | null
): ConversationDeliveryInput {
  const notice = {
    id: JSON.stringify(['delegation_result', run.runId, waitId]),
    conversationId: lead,
    timing: 'when_idle',
    source: 'delegation_result',
  } as const;
  if (run.origin === 'user') {
    return {
      ...notice,
      content: `System notification. Follow-up instructions for ${JSON.stringify(run.title)} (${run.id}) reached a user-initiated run. That run has ended (${status}). Any reply was addressed to the user and must not be treated as a delegation result. Read the conversation with linnya conversations read ${run.conversationId} before deciding whether to continue.`,
      summary: {
        key: 'conversation.delegation.user_run_ended',
        params: { title: run.title },
      },
    };
  }
  const command = `linnya delegations show ${run.id}${run.requestId ? ` --request-id ${run.requestId}` : ` --run-id ${run.runId}`}`;
  return {
    ...notice,
    content: `System notification. Delegation ${JSON.stringify(run.title)} (${run.id}), run ${run.runId}: ${status}. Inspect with ${command}. ${waitId ? 'Only the user can answer or approve.' : 'Check the final answer and any open proposals (linnya decisions list) before deciding on the next step.'}`,
    summary: {
      key: 'conversation.delegation.result',
      params: { title: run.title, status: { key: `conversation.delegation.${status}` } },
    },
  };
}

/** 唯一键只取正式的交互或审批身份。等待已解开时，尚未送达的旧提醒一同失效。 */
export function wakeChanges(
  run: ForegroundFact,
  approvals: readonly { approval_request_id: string }[]
) {
  if (stoppedByLead(run)) return { terminal: true, changes: [] };
  if (run.status === 'awaiting_user' && run.interaction) {
    return {
      terminal: false,
      changes: [{ key: `interaction:${run.interaction}`, status: 'awaiting_answer' }],
    };
  }
  if (run.status === 'running') {
    return {
      terminal: false,
      changes: approvals.map(item => ({
        key: `approval:${item.approval_request_id}`,
        status: 'awaiting_approval',
      })),
    };
  }
  if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
    return { terminal: true, changes: [{ key: null, status: run.status }] };
  }
  return { terminal: false, changes: [] };
}
