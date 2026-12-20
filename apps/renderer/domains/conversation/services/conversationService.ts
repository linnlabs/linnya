import { apiFetch, getApiBaseUrl } from '../../../shared/services/aiService/common';
import { normalizeHttpErrorPayload } from './errorNormalizer';
import { resolveCurrentConversationMessage } from '../functions/resolveCurrentConversationMessage';
import { isRecord } from '../utils/typeGuards';
import type {
  ConversationTransportError,
  ConversationTransportOutcome,
} from '../definitions/conversationTransport';
import type {
  ConversationUserInputCommittedEvent,
  ConversationInteractionResponseRequest,
  ConversationNextRequest,
  IncrementalEvent,
} from '@app/schemas';
import { ConversationUserInputCommittedEventSchema } from '@app/schemas';
import {
  createServerSentEventFrameParser,
  validateSSEEvent,
  type ServerSentEventFrame,
  type SSEEvent,
  type SSETransportEndEvent,
} from '@linnlabs/linnkit/contracts';

export type { IncrementalEvent, ConversationNextRequest };

type StreamCallbackResult = void | Promise<void>;

export type { ConversationTransportError, ConversationTransportOutcome };

export interface ConversationStreamCallbacks {
  /** Host 的提交确认不属于 Linnkit SSEEvent，不能进入消息投影。 */
  onUserInputCommitted?: (event: ConversationUserInputCommittedEvent) => StreamCallbackResult;
  onEvent: (event: SSEEvent) => StreamCallbackResult;
  onTransportError?: (error: ConversationTransportError) => StreamCallbackResult;
  /** reader 释放后再收尾，本地失败时没有服务端事件。 */
  onTransportEnd?: (event?: SSETransportEndEvent) => StreamCallbackResult;
}

class SseCallbackDispatchError extends Error {
  readonly cause: unknown;

  constructor(eventType: string, data: unknown, error: unknown) {
    const eventId = isRecord(data) && typeof data.id === 'string' ? data.id : 'unknown';
    const reason = error instanceof Error ? error.message : String(error);
    super(`SSE callback failed: type=${eventType}, id=${eventId}, reason=${reason}`);
    this.name = 'SseCallbackDispatchError';
    this.cause = error;
  }
}

class SseProtocolError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SseProtocolError';
    this.cause = cause;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error
    ? error.name === 'AbortError'
    : isRecord(error) && error.name === 'AbortError';
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

async function publishTransportOutcome(
  callbacks: ConversationStreamCallbacks,
  outcome: ConversationTransportOutcome
): Promise<ConversationTransportOutcome> {
  if (outcome.kind === 'failed') {
    await callbacks.onTransportError?.(outcome.failure);
  }
  if (outcome.event) {
    await callbacks.onTransportEnd?.(outcome.event);
  } else {
    await callbacks.onTransportEnd?.();
  }
  return outcome;
}

/** 发送或恢复会话请求。连接收尾只描述本次 reader，不代表 run 终态。 */
export async function streamConversation(
  req:
    | ConversationNextRequest
    | ConversationInteractionResponseRequest
    | import('@app/schemas').ConversationRunContinueRequest,
  callbacks: ConversationStreamCallbacks,
  signal?: AbortSignal,
  endpoint = '/api/v1/conversation/next'
): Promise<ConversationTransportOutcome> {
  let response: Response;
  try {
    const baseUrl = await getApiBaseUrl();
    response = await apiFetch(`${baseUrl}${endpoint}`, {
      longStream: true,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Cache-Control': 'no-cache',
      },
      body: JSON.stringify(req),
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      return publishTransportOutcome(callbacks, { kind: 'interrupted' });
    }
    return publishTransportOutcome(callbacks, {
      kind: 'failed',
      failure: {
        source: 'client',
        kind: 'network',
        error: toError(error),
      },
    });
  }

  // 处理请求失败的情况
  if (!response.ok) {
    const bodyText = await readResponseBodyText(response);
    const normalized = normalizeHttpErrorPayload(
      {
        status: response.status,
        statusText: response.statusText,
        bodyText,
      },
      {
        resolveMessage: resolveCurrentConversationMessage,
      }
    );
    return publishTransportOutcome(callbacks, {
      kind: 'failed',
      failure: {
        source: 'client',
        kind: 'http',
        error: new Error(normalized.userMessage),
        ...(normalized.errorCode ? { errorCode: normalized.errorCode } : {}),
        ...(normalized.retryable === undefined ? {} : { retryable: normalized.retryable }),
        details: {
          ...normalized.details,
          ...(normalized.rawMessage === undefined ? {} : { rawMessage: normalized.rawMessage }),
        },
      },
    });
  }
  if (!response.body) {
    return publishTransportOutcome(callbacks, {
      kind: 'failed',
      failure: {
        source: 'client',
        kind: 'protocol',
        error: new Error('SSE response is missing a readable body'),
        errorCode: 'SSE_BODY_MISSING',
      },
    });
  }

  const reader = response.body.getReader();
  const frameParser = createServerSentEventFrameParser();
  let transportEndEvent: SSETransportEndEvent | undefined;
  let transportFailure: ConversationTransportError | undefined;
  let reachedReaderEnd = false;
  let wasInterrupted = false;

  const dispatchFrame = async (frame: ServerSentEventFrame): Promise<void> => {
    // fetch 取消后 reader 仍可能吐出已缓冲 frame；这些事件仍属于旧请求。
    signal?.throwIfAborted();
    const eventType = frame.event ?? 'message';
    let data: unknown;
    try {
      data = JSON.parse(frame.data);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new SseProtocolError(
        `Invalid SSE JSON payload: event=${eventType}, reason=${reason}`,
        error
      );
    }

    if (eventType === 'user_input_committed') {
      let event: ConversationUserInputCommittedEvent;
      try {
        event = ConversationUserInputCommittedEventSchema.parse(data);
      } catch (error) {
        throw new SseProtocolError(
          `Invalid SSE payload for event=${eventType}: ${toError(error).message}`,
          error
        );
      }
      try {
        await callbacks.onUserInputCommitted?.(event);
      } catch (error) {
        throw new SseCallbackDispatchError(eventType, data, error);
      }
      return;
    }

    const validation = validateSSEEvent(data);
    if (!validation.success) {
      throw new SseProtocolError(
        `Invalid SSE payload for event=${eventType}: ${validation.error.message}`
      );
    }
    const event = validation.data;
    if (event.type !== eventType) {
      throw new SseProtocolError(
        `SSE event name/payload mismatch: event=${eventType}, payload=${event.type}`
      );
    }

    // 传输结果先暂存，必须等 reader 释放后再通知调用方，避免结算流程反向等待连接。
    if (event.type === 'transport_error') {
      transportFailure = { source: 'server', event };
      return;
    }
    if (event.type === 'transport_end') {
      transportEndEvent = event;
      return;
    }

    try {
      // 等待当前事件的投影和副作用，确保父工具先于子运行轨迹落地。
      await callbacks.onEvent(event);
    } catch (error) {
      throw new SseCallbackDispatchError(eventType, data, error);
    }
  };

  // 循环读取和解析 SSE 数据流
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        for (const frame of frameParser.finish()) {
          await dispatchFrame(frame);
        }
        reachedReaderEnd = true;
        if (!transportEndEvent && !transportFailure) {
          transportFailure = {
            source: 'client',
            kind: 'protocol',
            error: new Error('SSE connection closed before transport_end'),
            errorCode: 'SSE_UNEXPECTED_EOF',
            retryable: true,
          };
        }
        break;
      }

      for (const frame of frameParser.feed(value)) {
        await dispatchFrame(frame);
      }
    }
  } catch (e: unknown) {
    // 服务端已明确结束后，底层断连不能把已完整到达的答案改判为失败。
    if (transportEndEvent) {
      console.warn(
        '[ConversationService] 流读取异常发生在 transport_end 之后（忽略为非致命噪声）:',
        e
      );
    } else if (!isAbortError(e)) {
      console.error('[ConversationService] 流读取异常:', e);
      transportFailure = {
        source: 'client',
        kind:
          e instanceof SseCallbackDispatchError
            ? 'projection'
            : e instanceof SseProtocolError
              ? 'protocol'
              : 'network',
        error: toError(e),
      };
    } else {
      wasInterrupted = true;
    }
  } finally {
    if (!reachedReaderEnd) {
      try {
        await reader.cancel();
      } catch (cleanupError) {
        console.warn('[ConversationService] 取消未完成的 SSE reader 失败:', cleanupError);
      }
    }
    try {
      reader.releaseLock();
    } catch (cleanupError) {
      console.warn('[ConversationService] 释放 SSE reader 锁失败:', cleanupError);
    }
  }

  if (transportFailure) {
    return publishTransportOutcome(callbacks, {
      kind: 'failed',
      failure: transportFailure,
      ...(transportEndEvent ? { event: transportEndEvent } : {}),
    });
  }
  if (transportEndEvent) {
    return publishTransportOutcome(callbacks, { kind: 'ended', event: transportEndEvent });
  }
  if (!wasInterrupted) {
    throw new Error('Conversation transport finished without an outcome');
  }
  return publishTransportOutcome(callbacks, { kind: 'interrupted' });
}

/**
 * @function fetchConversationEvents
 * @description 拉取指定会话的事件快照，主要用于 DevTools 或调试。
 *
 * @param conversationId {string} - 要查询的会话 ID。
 * @param from {number | undefined} - 从哪个事件版本号开始拉取（增量更新）。
 * @returns 会话事件快照，包含当前 revision、查询起点与事件列表。
 */
export async function fetchConversationEvents(
  conversationId: string,
  from?: number
): Promise<{ conversation_id: string; revision: number; from: number; events: unknown[] }> {
  const baseUrl = await getApiBaseUrl();
  const qs = typeof from === 'number' && from > 0 ? `?from=${from}` : '';
  const url = `${baseUrl}/api/v1/conversation/events/${encodeURIComponent(conversationId)}${qs}`;
  const res = await apiFetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Failed to fetch events (${res.status})`);
  }
  return await res.json();
}

async function readResponseBodyText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
