import type { WorkbenchQuestionAnswer, WorkbenchQuestionDetail } from '@app/schemas/workbench';
import {
  ConversationControlError, isForegroundRootRun, pendingQuestionnaire, readPendingInteraction,
} from '../../conversation-control';
import type { WorkbenchPorts } from '../definitions/workbenchPorts';

type Outcome = { kind: 'closed' | 'invalid' | 'answered' } | { kind: 'detail'; detail: WorkbenchQuestionDetail };

/** 详情只投影表单和公开身份。提交由 respond 重新取当前交互的恢复凭据，不能信任先前打开时的快照。 */
export async function workbenchQuestion(
  ports: WorkbenchPorts, runId: string, answer?: WorkbenchQuestionAnswer,
): Promise<Outcome> {
  const run = ports.loadRun(runId);
  if (run?.status !== 'awaiting_user' || !isForegroundRootRun(run)) return { kind: 'closed' };
  try {
    if (answer) {
      await ports.respond({
        command: 'answer_questionnaire', conversation_id: run.conversationId, expected_run_id: runId,
        expected_interaction_id: answer.interaction_id, answers: answer.answers,
      });
      return { kind: 'answered' };
    }
    const interaction = readPendingInteraction(run, await ports.readMessageTail(run.conversationId));
    const questionnaire = pendingQuestionnaire(interaction);
    if (!questionnaire) return { kind: 'closed' };
    return { kind: 'detail', detail: {
      run_id: runId, conversation_id: run.conversationId, interaction_id: interaction.interactionId,
      tool_call_id: interaction.toolCallId, questionnaire,
    } };
  } catch (error) {
    if (error instanceof ConversationControlError) {
      if (error.code === 'interaction_mismatch' || error.code === 'no_active_run') return { kind: 'closed' };
      if (error.code === 'invalid_request') return { kind: 'invalid' };
    }
    // 对话窗口可能先一步提交。每次恢复都会换 execution，即使同一运行已经在等下一份问卷。
    const current = ports.loadRun(runId);
    if (current?.status !== 'awaiting_user' || current.metadata?.executionId !== run.metadata?.executionId) {
      return { kind: 'closed' };
    }
    throw error;
  }
}
