import { errorToString, isRecord } from '@linnya/foundation';
import { readPrimaryReasoningEffort } from '@/domains/model-configuration';
import { apiFetch, getApiBaseUrl } from '../../../shared/services/aiService/common';
import { GenerationStreamError } from '../definitions/generationStream';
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

function parseAgentRunHttpFailure(status: number, detail: string): GenerationStreamError {
  const trimmed = detail.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) {
        const errorCode =
          typeof parsed.error_code === 'string' && parsed.error_code.length > 0
            ? parsed.error_code
            : typeof parsed.code === 'string' && parsed.code.length > 0
              ? parsed.code
              : `http_${status}`;
        const nestedError = isRecord(parsed.error) ? parsed.error : null;
        const message =
          typeof parsed.message === 'string' && parsed.message.length > 0
            ? parsed.message
            : typeof parsed.error === 'string' && parsed.error.length > 0
              ? parsed.error
              : nestedError && typeof nestedError.message === 'string' && nestedError.message.length > 0
                ? nestedError.message
                : `HTTP ${status}`;
        return new GenerationStreamError(message, 'http_error', errorCode);
      }
    } catch {
      // 非 JSON 错误体按状态码归类，不把原始内容暴露给上层作为分类依据。
    }
  }
  return new GenerationStreamError(trimmed || `HTTP ${status}`, 'http_error', `http_${status}`);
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
    const body = createAgentRunRequest(request, modelId, reasoningEffort);

    let response: Response;
    try {
      const baseUrl = await getApiBaseUrl();
      if (signal?.aborted) throw createAbortError();

      response = await apiFetch(`${baseUrl}/api/v1/conversation/next`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal ?? undefined,
      });
    } catch (fetchError) {
      if (isAbortError(fetchError) || signal?.aborted) throw createAbortError();
      if (fetchError instanceof GenerationStreamError) throw fetchError;
      throw new GenerationStreamError(errorToString(fetchError), 'transport_error');
    }

    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch (readError) {
        console.warn('[ModelInference] 读取 Agent 流错误响应体失败:', readError);
      }
      throw parseAgentRunHttpFailure(response.status, detail);
    }
    if (!response.body) {
      throw new GenerationStreamError('Agent stream response has no body', 'protocol');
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
    // 只有流与传输失败归类为 GenerationStreamError 并走 onError；调用方回调自己抛出的异常原样透传。
    if (error instanceof GenerationStreamError) {
      console.error('[ModelInference] Agent 流式请求失败:', error);
      callbacks.onError?.(error);
      throw error;
    }
    throw error;
  }
}
