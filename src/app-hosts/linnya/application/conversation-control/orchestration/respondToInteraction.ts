import { CONVERSATION_CONTROL_SCHEMA_VERSION, type ConversationControlSendRequest } from '@app/schemas';
import { ConversationControlError } from '../definitions/conversationControlError';
import type {
  ConversationControlFlowPort, ConversationControlHistoryPort, ConversationControlMessageWindow,
  ConversationControlRunPort, ConversationControlUseCase,
} from '../definitions/conversationControlUseCase';
import { projectInteractionResponse } from '../functions/projectInteractionResponse';
import { readPendingInteraction } from '../functions/readPendingInteraction';
import { selectStatusRun } from '../functions/selectForegroundRun';

export async function resolveConversationProjectId(
  ports: { history: Pick<ConversationControlHistoryPort, 'readConversationProjectId'> },
  request: Pick<ConversationControlSendRequest, 'conversation_id' | 'project_id'>
): Promise<string | undefined> {
  if (!request.conversation_id) {
    return request.project_id;
  }

  const persistedProjectId = await ports.history.readConversationProjectId(request.conversation_id);
  if (persistedProjectId === undefined) {
    throw new ConversationControlError(
      'invalid_request',
      `Conversation ${request.conversation_id} does not exist`
    );
  }
  if (request.project_id && request.project_id !== persistedProjectId) {
    throw new ConversationControlError(
      'invalid_request',
      `Conversation ${request.conversation_id} belongs to another Workspace project`
    );
  }
  // 续跑和审批均继承持久化作用域；无项目聊天仍合法，但不能借续跑迁移项目。
  return persistedProjectId ?? undefined;
}

export async function readInteractionWindow(
  ports: { history: Pick<ConversationControlHistoryPort, 'readTail'> },
  conversationId: string
): Promise<ConversationControlMessageWindow> {
  return ports.history.readTail(conversationId, 200);
}

/** CLI 和总览共用当前前台运行、持久交互身份及项目核对，最后由 Flow 原子接纳。 */
export function createInteractionResponder(ports: {
  runs: ConversationControlRunPort;
  history: Pick<ConversationControlHistoryPort, 'readTail' | 'readConversationProjectId'>;
  flow: Pick<ConversationControlFlowPort, 'respond'>;
  now: () => number;
}): ConversationControlUseCase['respond'] {
  return async request => {
    const runs = await ports.runs.findByConversation(request.conversation_id);
    const run = selectStatusRun(request.conversation_id, runs);
    if (!run || run.status !== 'awaiting_user') {
      throw new ConversationControlError(
        'no_active_run',
        `Conversation ${request.conversation_id} is not awaiting user input`
      );
    }
    const interaction = readPendingInteraction(
      run,
      await readInteractionWindow(ports, request.conversation_id)
    );
    if (interaction.interactionId !== request.expected_interaction_id
      || (request.command === 'answer_questionnaire' && run.runId !== request.expected_run_id)) {
      throw new ConversationControlError(
        'interaction_mismatch',
        `Expected interaction ${request.expected_interaction_id} is no longer pending`
      );
    }
    const projectId = await resolveConversationProjectId(ports, request);
    const acceptance = await ports.flow.respond(
      projectInteractionResponse(
        { ...request, project_id: projectId },
        run,
        interaction,
        ports.now()
      )
    );
    return {
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      ok: true,
      command: 'respond',
      receipt: {
        conversation_id: acceptance.conversationId,
        interaction_id: interaction.interactionId,
        turn_id: acceptance.turnId,
        run_id: acceptance.runId,
        execution_id: acceptance.executionId,
        agent_id: acceptance.agentId,
        accepted_at: acceptance.acceptedAt,
      },
    };
  };
}
