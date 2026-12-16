import { createConversationNextRequest, createIncrementalUserInputEvent } from '@app/schemas';
import type { ReasoningEffort } from '@linnlabs/linnkit/contracts';

export interface AgentRunRequest {
  readonly prompt: string;
  readonly promptKey: string;
  readonly conversationId?: string;
  readonly turnId?: string;
  readonly persist?: boolean;
  readonly historyMode?: 'isolated';
  readonly enableTools?: boolean;
  readonly documentFragment?: string;
  readonly reviewRunId?: string;
  readonly agentId?: string;
  readonly chunkIndex?: number;
  readonly totalChunks?: number;
  readonly reviewBackground?: string;
  readonly reviewGoal?: string;
}

export function createAgentRunRequest(
  request: AgentRunRequest,
  modelId: string | null,
  reasoningEffort: ReasoningEffort | undefined,
) {
  const options = {
    mode: 'agent' as const,
    promptKey: request.promptKey,
    model_id: modelId ?? undefined,
    reasoning_effort: reasoningEffort,
    turn_id: request.turnId,
    document_fragment: request.documentFragment,
    review_run_id: request.reviewRunId,
    agent_id: request.agentId,
    chunk_index: request.chunkIndex,
    total_chunks: request.totalChunks,
    review_background: request.reviewBackground,
    review_goal: request.reviewGoal,
    enableTools: request.enableTools ?? true,
    persist: request.persist ?? false,
    history_mode: request.historyMode,
  };

  return createConversationNextRequest(
    request.conversationId,
    [
      createIncrementalUserInputEvent(request.prompt, {
        source: 'editor',
        turn_id: options.turn_id,
      }),
    ],
    options,
  );
}
