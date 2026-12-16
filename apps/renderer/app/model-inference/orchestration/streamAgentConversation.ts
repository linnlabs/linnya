import { errorToString } from '@linnya/foundation';
import { readPrimaryReasoningEffort } from '@/domains/model-configuration';
import { apiFetch, getApiBaseUrl } from '../../../shared/services/aiService/common';
import {
  createAgentRunRequest,
  type AgentRunRequest,
} from '../functions/createAgentRunRequest';
import { determineModelId } from './determineModelId';
import { readGenerationEventStream } from './readGenerationEventStream';
import { createAbortError, isAbortError } from './readServerSentEventFrames';

export type { AgentRunRequest };

export interface AgentRunCallbacks {
  readonly onOpen?: () => void;
  readonly onTextChunk?: (chunk: string) => void;
  /** 模型重试撤回了已发出的正文：丢掉此前收到的分片，之后的分片从头开始。 */
  readonly onTextReset?: () => void;
  readonly onThought?: (eventData: unknown) => void;
  readonly onSummarizationStart?: (eventData: unknown) => void;
  readonly onSummarizationEnd?: (eventData: unknown) => void;
  readonly onError?: (error: Error) => void;
  readonly onStreamEnd?: (eventData?: unknown) => void;
}

/**
 * 发起独立 Agent 运行的流式请求（POST /api/v1/conversation/next）。
 *
 * 仅服务需要工具调用或 Agent loop 的非对话面板入口（例如文档审阅）；
 * 一次性纯文字生成应走 runOneShot / streamOneShot。
 */
export async function streamAgentRun(
  request: AgentRunRequest,
  callbacks: AgentRunCallbacks = {},
  signal: AbortSignal | null = null,
): Promise<void> {
  try {
    if (signal?.aborted) throw createAbortError();

    const modelId = determineModelId(request.promptKey);
    const reasoningEffort = readPrimaryReasoningEffort() ?? undefined;
    const baseUrl = await getApiBaseUrl();
    if (signal?.aborted) throw createAbortError();

    const body = createAgentRunRequest(request, modelId, reasoningEffort);
    const response = await apiFetch(`${baseUrl}/api/v1/conversation/next`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ?? undefined,
    });
    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch (readError) {
        console.warn('[ModelInference] 读取 Agent 流错误响应体失败:', readError);
      }
      throw new Error(detail || `HTTP ${response.status}`);
    }
    if (!response.body) {
      throw new Error('Agent stream response has no body');
    }

    callbacks.onOpen?.();

    let finalAnswer: unknown;
    await readGenerationEventStream(
      response.body,
      (event) => {
        if (event.type === 'summarization_start') {
          callbacks.onSummarizationStart?.(event);
        } else if (event.type === 'summarization_end') {
          callbacks.onSummarizationEnd?.(event);
        } else if (event.type === 'thought') {
          callbacks.onThought?.(event);
        } else if (event.type === 'final_answer_chunk') {
          if (event.chunk) callbacks.onTextChunk?.(event.chunk);
        } else if (event.type === 'final_answer_reset') {
          callbacks.onTextReset?.();
        } else if (event.type === 'final_answer') {
          finalAnswer = event;
        }
      },
      signal,
    );

    callbacks.onStreamEnd?.(finalAnswer);
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw createAbortError();
    }
    const resolvedError = error instanceof Error ? error : new Error(errorToString(error));
    console.error('[ModelInference] Agent 流式请求失败:', resolvedError);
    callbacks.onError?.(resolvedError);
    throw new Error(`Agent stream request failed: ${resolvedError.message}`);
  }
}
