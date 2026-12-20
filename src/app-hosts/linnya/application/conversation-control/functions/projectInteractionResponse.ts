import type {
  ConversationControlRespondRequest,
  ConversationInteractionResponseRequest,
  JsonValue,
} from '@app/schemas';
import { projectQuestionnaireResponse } from './questionnaireResponse';
import type { ConversationControlRunRecord, QuestionnaireReply } from '../definitions/conversationControlUseCase';
import type { PendingInteractionControl } from './readPendingInteraction';

function responsePayload(response: ConversationControlRespondRequest['response']): JsonValue {
  switch (response.kind) {
    case 'approve':
      return { action: 'approve' };
    case 'skip':
      return { skipped: true };
    case 'submit':
    case 'modify':
      return response.value;
  }
}

function projectControlResponse(request: ConversationControlRespondRequest) {
  const payload = responsePayload(request.response);
  return {
    observation: JSON.stringify(payload),
    data: payload,
    interaction_status:
      request.response.kind === 'approve'
        ? 'approved'
        : request.response.kind === 'skip'
          ? 'skipped'
          : request.response.kind === 'modify'
            ? 'modified'
            : 'submitted',
    interaction_response: payload,
  } as const;
}

export function projectInteractionResponse(
  request: (ConversationControlRespondRequest | QuestionnaireReply) & { project_id?: string },
  run: ConversationControlRunRecord,
  interaction: PendingInteractionControl,
  submittedAt: number,
): ConversationInteractionResponseRequest {
  return {
    conversation_id: request.conversation_id,
    run_id: run.runId,
    interaction_id: interaction.interactionId,
    resume_token: interaction.resumeToken,
    checkpoint_revision: interaction.checkpointRevision,
    tool_call_id: interaction.toolCallId,
    tool_name: interaction.toolName,
    ...(request.command === 'answer_questionnaire'
      ? projectQuestionnaireResponse(interaction, request.answers)
      : projectControlResponse(request)),
    interaction_submitted_at: submittedAt,
    project_id: request.project_id,
    project_metadata: request.project_id ? { id: request.project_id } : undefined,
  };
}
