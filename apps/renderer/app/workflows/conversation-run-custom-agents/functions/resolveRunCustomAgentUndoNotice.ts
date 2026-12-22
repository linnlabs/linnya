import type {
  ConversationRunCustomAgentsUndoResult,
} from '@app/schemas/custom-agent-requests';
import {
  resolveCustomAgentFailureMessage,
  type CustomAgentMessageResolver,
} from '@/domains/custom-agents';

export interface RunCustomAgentUndoNotice {
  readonly text: string;
  readonly tone: 'success' | 'error';
}

/** 撤销一轮里的 Agent 改动后给用户的提示：成功、后来又被改过、其他失败。 */
export function resolveRunCustomAgentUndoNotice(
  result: ConversationRunCustomAgentsUndoResult,
  name: string,
  message: CustomAgentMessageResolver,
): RunCustomAgentUndoNotice {
  if (result.status === 'ok') {
    return {
      text: result.agent.deletedAt !== null
        ? message('customAgents.card.undoDeleted', { name })
        : message('customAgents.card.undoUpdated', { name }),
      tone: 'success',
    };
  }
  if (result.code === 'changed_later') {
    return { text: message('customAgents.card.undoChangedLater'), tone: 'error' };
  }
  return {
    text: resolveCustomAgentFailureMessage(result, message),
    tone: 'error',
  };
}
