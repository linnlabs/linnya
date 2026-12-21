import type { ConversationControlDecisionsRequest, ConversationControlDecisionsResponse } from '@app/schemas';
import type { ConversationDecisions } from '../../conversation-decisions';
import { ConversationControlError } from '../definitions/conversationControlError';

/** 供外部 Agent 等答复。读到答复即记为已读取，与 `decisions show` 相同，总览随之不再显示“等待读取”。 */
export function controlDecisions(
  decisions: Pick<ConversationDecisions, 'readExternal'> | undefined, request: ConversationControlDecisionsRequest,
): ConversationControlDecisionsResponse {
  if (!decisions) throw new ConversationControlError('capability_unavailable', 'Decision cards are unavailable in this Host');
  const decision = decisions.readExternal(request.id);
  if (!decision) {
    throw new ConversationControlError('invalid_request',
      `No decision card ${request.id} was submitted by an external agent. Cards from Linnya conversations are answered there.`);
  }
  const { answer, proposal } = decision;
  return {
    schema_version: 1, ok: true, command: 'decisions', action: 'read_external',
    decision: {
      id: decision.id, project_id: decision.projectId, title: proposal.title,
      status: decision.status, replaced_by: decision.replacedBy,
      answer: answer && {
        option: proposal.options.find(option => option.id === answer.option_id) ?? null,
        note: answer.note, answered_at: answer.answered_at,
      },
    },
  };
}
