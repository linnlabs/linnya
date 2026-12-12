import { createConversationNextRequest, createIncrementalUserInputEvent } from '@app/schemas';
import type { GenerateTextRequestParams } from '../orchestration/unifiedApiService';

export function createEditorGenerationRequest(
  params: GenerateTextRequestParams,
  responseMode: 'buffered' | 'stream',
  modelId: string | null,
  reasoningEffort: GenerateTextRequestParams['reasoning_effort']
) {
  const { prompt_key: promptKey = 'default', mode = 'agent' } = params;
  // 编辑上下文可能传 null；序列化时省略它，同时保留有效的空串、false 和 0。
  const options = {
    mode,
    promptKey,
    model_id: modelId ?? undefined,
    reasoning_effort: reasoningEffort,
    turn_id: params.turn_id ?? undefined,
    context_before: params.context_before ?? undefined,
    context_after: params.context_after ?? undefined,
    current_block_content: params.current_block_content ?? undefined,
    document_fragment: params.document_fragment ?? undefined,
    fences: params.fences ?? undefined,
    conversationHistory: params.conversationHistory ?? undefined,
    review_run_id: params.review_run_id ?? undefined,
    agent_id: params.agent_id ?? undefined,
    chunk_index: params.chunk_index ?? undefined,
    total_chunks: params.total_chunks ?? undefined,
    review_background: params.review_background ?? undefined,
    review_goal: params.review_goal ?? undefined,
    enableTools: params.enableTools ?? undefined,
    availableTools: params.availableTools ?? undefined,
    persist: params.persist ?? false,
    history_mode: params.history_mode ?? undefined,
    // 补全与后台标题使用缓冲入口；逐段写入编辑器的旧入口只发送共用字段。
    ...(responseMode === 'buffered' && {
      run_lane: params.run_lane ?? undefined,
      event_visibility: params.event_visibility ?? undefined,
      completionLengthHint: params.completion_length_hint ?? undefined,
      recentRejections: params.recent_rejections ?? undefined,
      behaviorSummary: params.behavior_summary ?? undefined,
      intentKey: params.intent_key ?? undefined,
      intentConfidence: params.intent_confidence ?? undefined,
      intentConstraints: params.intent_constraints ?? undefined,
    }),
  };
  return createConversationNextRequest(
    params.conversationId,
    [
      createIncrementalUserInputEvent(params.prompt, {
        source: 'editor',
        turn_id: options.turn_id,
      }),
    ],
    options
  );
}
