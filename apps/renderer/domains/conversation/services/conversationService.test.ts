/**
 * @file apps/renderer/domains/conversation/services/conversationService.test.ts
 * @description conversationService 的网络层错误收敛测试
 *
 * 目标：
 * - 非 2xx / reader failure 是客户端 transport error，不能伪造成 RuntimeEvent error；
 * - 服务端事件必须通过共享 schema 校验，transport_end 只收敛当前 reader。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ConversationNextRequest, ConversationUserInputCommittedEvent } from '@app/schemas';
import { createPinia, setActivePinia } from 'pinia';
// 由于 conversationService 在模块顶层依赖 getApiBaseUrl，这里用 mock 固定返回值，避免访问真实环境
vi.mock('../../../shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => 'http://localhost:9999',
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

import { streamConversation, type ConversationTransportError } from './conversationService';
import {
  createSSEHistorySummaryEvent,
  createSSETransportEndEvent,
  createSSETransportErrorEvent,
  createSSEThoughtEvent,
  type SSESummarizationErrorEvent,
  type SSETransportEndEvent,
  type SSEUserInputEvent,
  type SSEEvent,
  RunIdSchema,
} from '@linnlabs/linnkit/contracts';

function createStreamingResponseFromChunks(payloadChunks: readonly Uint8Array[]): {
  readonly response: Response;
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
} {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of payloadChunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  const response = new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
  if (!response.body) {
    throw new Error('streaming response body is required');
  }
  const reader = response.body.getReader();
  vi.spyOn(response.body, 'getReader').mockReturnValue(reader);
  return { response, reader };
}

function createStreamingResponse(payloadText?: string): {
  readonly response: Response;
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
} {
  const transportEnd = createSSETransportEndEvent('end-test', 'conv-stream', 'turn-stream', {
    execution_id: 'execution-stream',
    reason: 'complete',
  });
  const payload = payloadText ?? `event: transport_end\ndata: ${JSON.stringify(transportEnd)}\n\n`;
  return createStreamingResponseFromChunks([new TextEncoder().encode(payload)]);
}

describe('conversationService - HTTP 非 2xx 错误收敛', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    { status: 429, statusText: 'Too Many Requests', body: JSON.stringify({ error: { message: 'Rate limit exceeded' } }) },
    { status: 500, statusText: 'Internal Server Error', body: 'not-json' },
  ])('HTTP $status 作为客户端 transport error 上报，不伪造服务端 RuntimeEvent', async ({ status, statusText, body }) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, statusText })));
    const onEvent = vi.fn();
    const onTransportError = vi.fn<(e: ConversationTransportError) => void>();
    const onTransportEnd = vi.fn<(e?: SSETransportEndEvent) => void>();
    const req: ConversationNextRequest = {
      conversation_id: `conv_test_${status}`,
      new_events: [],
      options: {},
    };

    await streamConversation(req, { onEvent, onTransportError, onTransportEnd });

    expect(onEvent).not.toHaveBeenCalled();
    expect(onTransportError).toHaveBeenCalledTimes(1);
    const failure = onTransportError.mock.calls[0]?.[0];
    expect(failure?.source).toBe('client');
    if (!failure || failure.source !== 'client') throw new Error('expected client transport error');
    expect(failure.kind).toBe('http');
    expect(failure.errorCode).toBe(`HTTP_${status}`);
    expect(failure.retryable).toBe(true);
    expect(failure.error.message.length).toBeGreaterThan(0);
    if (status === 429) {
      expect(failure.error.message).toContain('请求过于频繁');
      expect(failure.details?.rawMessage).toBe('Rate limit exceeded');
    }
    expect(onTransportEnd).toHaveBeenCalledTimes(1);
    expect(onTransportEnd).toHaveBeenCalledWith();
  });

  it('自然读完 SSE 时只释放 reader 锁，不取消已完成的流', async () => {
    const { response, reader } = createStreamingResponse();
    const cancel = vi.spyOn(reader, 'cancel');
    const releaseLock = vi.spyOn(reader, 'releaseLock');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onTransportEnd = vi.fn<(e?: SSETransportEndEvent) => void>();

    await streamConversation({ conversation_id: 'conv-stream' }, { onEvent: vi.fn(), onTransportEnd });

    expect(onTransportEnd).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('任意字节边界、CRLF 和多行 data 下仍严格按 wire 顺序分发', async () => {
    const thought = createSSEThoughtEvent('thought-chunked', 'conv-stream', 'turn-chunked', {
      delta: '中文思考',
    });
    const transportEnd = createSSETransportEndEvent('end-chunked', 'conv-stream', 'turn-chunked', {
      execution_id: 'execution-chunked',
      reason: 'complete',
    });
    const thoughtJson = JSON.stringify(thought);
    const multilineAt = thoughtJson.indexOf(',"turn_id"');
    if (multilineAt < 0) throw new Error('thought fixture must contain turn_id');
    const wire = [
      'event:thought\r\n',
      `data:${thoughtJson.slice(0, multilineAt + 1)}\r\n`,
      `data:${thoughtJson.slice(multilineAt + 1)}\r\n`,
      '\r\n',
      'event: transport_end\r\n',
      `data: ${JSON.stringify(transportEnd)}\r\n`,
      '\r\n',
    ].join('');
    const chunks = Array.from(new TextEncoder().encode(wire), byte => Uint8Array.of(byte));
    const { response } = createStreamingResponseFromChunks(chunks);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const order: string[] = [];

    const outcome = await streamConversation(
      { conversation_id: 'conv-stream' },
      {
        onEvent: async event => {
          if (event.type !== 'thought') throw new Error(`Unexpected event: ${event.type}`);
          order.push(`${event.type}:${event.delta}`);
        },
        onTransportEnd: async event => {
          order.push(`${event?.type}:${event?.reason}`);
        },
      }
    );

    expect(order).toEqual(['thought:中文思考', 'transport_end:complete']);
    expect(outcome).toEqual({ kind: 'ended', event: transportEnd });
  });

  it('坏 JSON 是显式 transport failure，不能静默丢失业务事件', async () => {
    const { response } = createStreamingResponse('event: thought\ndata: {"type":"thought"\n\n');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onEvent = vi.fn<(event: SSEEvent) => void>();
    const onTransportError = vi.fn<(event: ConversationTransportError) => void>();
    const onTransportEnd = vi.fn<(event?: SSETransportEndEvent) => void>();

    const outcome = await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent, onTransportError, onTransportEnd }
    );

    expect(onEvent).not.toHaveBeenCalled();
    expect(onTransportError).toHaveBeenCalledOnce();
    const failure = onTransportError.mock.calls[0]?.[0];
    if (!failure || failure.source !== 'client') throw new Error('expected client transport error');
    expect(failure.kind).toBe('protocol');
    expect(failure.error.message).toContain('Invalid SSE JSON payload: event=thought');
    expect(onTransportEnd).toHaveBeenCalledWith();
    expect(outcome).toEqual({ kind: 'failed', failure });
  });

  it('未收到 transport_end 就 EOF 时按传输协议失败收尾', async () => {
    const thought = createSSEThoughtEvent('thought-before-eof', 'conv-stream', 'turn-before-eof', {
      delta: 'partial thought',
    });
    const { response } = createStreamingResponse(
      `event: thought\ndata: ${JSON.stringify(thought)}\n\n`
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onEvent = vi.fn<(event: SSEEvent) => void>();
    const onTransportError = vi.fn<(event: ConversationTransportError) => void>();
    const onTransportEnd = vi.fn<(event?: SSETransportEndEvent) => void>();

    const outcome = await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent, onTransportError, onTransportEnd }
    );

    expect(onEvent).toHaveBeenCalledOnce();
    expect(onTransportError).toHaveBeenCalledOnce();
    const failure = onTransportError.mock.calls[0]?.[0];
    if (!failure || failure.source !== 'client') throw new Error('expected client transport error');
    expect(failure.kind).toBe('protocol');
    expect(failure.errorCode).toBe('SSE_UNEXPECTED_EOF');
    expect(failure.retryable).toBe(true);
    expect(onTransportEnd).toHaveBeenCalledWith();
    expect(outcome).toEqual({ kind: 'failed', failure });
  });

  it('严格解析并按顺序分发 user_input_committed', async () => {
    const committed: ConversationUserInputCommittedEvent = {
      id: 'message-committed',
      type: 'user_input_committed',
      timestamp: 1000,
      conversation_id: 'conv-stream',
      turn_id: 'turn-committed',
      operation: 'append',
      content: '',
      raw_content: '',
      attachments: [
        {
          id: 'attachment-committed',
          kind: 'image',
          assetId: 'asset-committed',
          mediaType: 'image/png',
          byteLength: 128,
          width: 16,
          height: 8,
          sha256: 'a'.repeat(64),
        },
      ],
    };
    const { response } = createStreamingResponse(
      `event: user_input_committed\ndata: ${JSON.stringify(committed)}\n\n`
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onUserInputCommitted = vi.fn<(event: ConversationUserInputCommittedEvent) => void>();

    const onEvent = vi.fn();
    await streamConversation({ conversation_id: 'conv-stream' }, { onEvent, onUserInputCommitted });
    expect(onEvent).not.toHaveBeenCalled();

    expect(onUserInputCommitted).toHaveBeenCalledOnce();
    expect(onUserInputCommitted).toHaveBeenCalledWith(committed);
  });

  it('拒绝携带 draft 身份或未知字段的 commit ack', async () => {
    const invalidAck = {
      id: 'message-invalid',
      type: 'user_input_committed',
      timestamp: 1000,
      conversation_id: 'conv-stream',
      turn_id: 'turn-invalid',
      operation: 'append',
      content: '',
      raw_content: '',
      attachments: [{ draftId: 'draft-leak', kind: 'image' }],
    };
    const { response } = createStreamingResponse(
      `event: user_input_committed\ndata: ${JSON.stringify(invalidAck)}\n\n`
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onUserInputCommitted = vi.fn<(event: ConversationUserInputCommittedEvent) => void>();
    const onTransportError = vi.fn<(event: ConversationTransportError) => void>();

    await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent: vi.fn(), onUserInputCommitted, onTransportError }
    );

    expect(onUserInputCommitted).not.toHaveBeenCalled();
    expect(onTransportError).toHaveBeenCalledOnce();
  });

  it('reader 异常中断时取消未完成的流并释放锁', async () => {
    const { response, reader } = createStreamingResponse();
    vi.spyOn(reader, 'read').mockRejectedValueOnce(new Error('reader failed'));
    const cancel = vi.spyOn(reader, 'cancel');
    const releaseLock = vi.spyOn(reader, 'releaseLock');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );
    const onTransportError = vi.fn<(e: ConversationTransportError) => void>();
    const onTransportEnd = vi.fn<(e?: SSETransportEndEvent) => void>();

    await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent: vi.fn(), onTransportError, onTransportEnd }
    );

    expect(onTransportError).toHaveBeenCalledTimes(1);
    const failure = onTransportError.mock.calls[0]?.[0];
    if (!failure || failure.source !== 'client') throw new Error('expected client transport error');
    expect(failure.kind).toBe('network');
    expect(onTransportEnd).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('合法 SSE 的业务回调失败时按流错误收尾，而不是误报为 JSON 解析失败', async () => {
    const thought = createSSEThoughtEvent(
      'thought-callback-failure',
      'conv-stream',
      'turn-callback-failure',
      { delta: 'thinking' }
    );
    const { response, reader } = createStreamingResponse(
      `event: thought\ndata: ${JSON.stringify(thought)}\n\n`
    );
    const cancel = vi.spyOn(reader, 'cancel');
    const releaseLock = vi.spyOn(reader, 'releaseLock');
    const parseWarning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );

    const onEvent = vi.fn<(event: SSEEvent) => Promise<void>>(async () => {
      throw new Error('projection failed');
    });
    const teardownOrder: string[] = [];
    cancel.mockImplementation(async () => {
      teardownOrder.push('reader.cancel');
    });
    releaseLock.mockImplementation(() => {
      teardownOrder.push('reader.releaseLock');
    });
    const onTransportError = vi.fn<(event: ConversationTransportError) => void>(() => {
      teardownOrder.push('transport.error');
    });
    const onTransportEnd = vi.fn<(event?: SSETransportEndEvent) => void>(() => {
      teardownOrder.push('transport.end');
    });

    await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent, onTransportError, onTransportEnd }
    );

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onTransportError).toHaveBeenCalledTimes(1);
    const callbackFailure = onTransportError.mock.calls[0]?.[0];
    if (!callbackFailure || callbackFailure.source !== 'client')
      throw new Error('expected client transport error');
    expect(callbackFailure.kind).toBe('projection');
    expect(callbackFailure.error.message).toContain(
      'type=thought, id=thought-callback-failure, reason=projection failed'
    );
    expect(onTransportEnd).toHaveBeenCalledTimes(1);
    expect(parseWarning).not.toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse SSE data'),
      expect.anything(),
      expect.anything()
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(teardownOrder).toEqual([
      'reader.cancel',
      'reader.releaseLock',
      'transport.error',
      'transport.end',
    ]);
  });

  it.each([
    {
      type: 'summarization_error',
      id: 'summary-error-1',
      summarization_id: 'summary-start-1',
      timestamp: 101,
      conversation_id: 'conv-stream',
      turn_id: 'turn-summary',
      run_id: RunIdSchema.parse('run-summary'),
      execution_id: 'execution-summary',
      error: 'summary failed',
    } satisfies SSESummarizationErrorEvent,
    {
      type: 'user_input',
      id: 'evt_steer_1',
      timestamp: 102,
      conversation_id: 'conv-stream',
      turn_id: 'turn-steer',
      run_id: RunIdSchema.parse('run-steer'),
      execution_id: 'execution-steer',
      content: '顺便看看机器学习',
      delivery: 'mid_run',
    } satisfies SSEUserInputEvent,
    createSSEHistorySummaryEvent(
      'history-summary-1', 'conv-stream', 'turn-summary', '前情摘要', ['evt_old_1'], 1, 1,
    ),
  ])('将 $type 原样分发一次，transport_end 只交给收尾回调', async event => {
    const transportEnd = createSSETransportEndEvent('end', 'conv-stream', event.turn_id, {
      execution_id: 'execution-stream', reason: 'complete',
    });
    const { response } = createStreamingResponse([
      `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      `event: transport_end\ndata: ${JSON.stringify(transportEnd)}\n\n`,
    ].join(''));
    vi.stubGlobal('fetch', vi.fn(async () => response));

    const onEvent = vi.fn();
    const onTransportEnd = vi.fn();
    await streamConversation({ conversation_id: 'conv-stream' }, { onEvent, onTransportEnd });
    expect(onEvent).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledWith(event);
    expect(onTransportEnd).toHaveBeenCalledWith(transportEnd);
  });

  it('服务端 transport_error 与 transport_end 在释放 reader 后依次通知，不能进入业务投影', async () => {
    const scope = { execution_id: 'execution-stream' };
    const failure = createSSETransportErrorEvent('err', 'conv-stream', 'turn', 'failure', scope);
    const end = createSSETransportEndEvent('end', 'conv-stream', 'turn', { ...scope, reason: 'error' });
    const { response, reader } = createStreamingResponse(
      [failure, end].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    );
    vi.stubGlobal('fetch', vi.fn(async () => response));
    const release = vi.spyOn(reader, 'releaseLock');
    const onEvent = vi.fn();
    const onTransportError = vi.fn();
    const onTransportEnd = vi.fn();

    const outcome = await streamConversation({ conversation_id: 'conv-stream' }, {
      onEvent, onTransportError, onTransportEnd,
    });
    expect(onEvent).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledBefore(onTransportError);
    expect(onTransportError).toHaveBeenCalledBefore(onTransportEnd);
    expect(onTransportError).toHaveBeenCalledWith({ source: 'server', event: failure });
    expect(onTransportEnd).toHaveBeenCalledWith(end);
    expect(outcome).toEqual({ kind: 'failed', failure: { source: 'server', event: failure }, event: end });
  });

  it('请求取消后不得分发 reader 中残留的业务事件', async () => {
    const thought = createSSEThoughtEvent(
      'thought-after-abort',
      'conv-stream',
      'turn-after-abort',
      { delta: 'stale thinking' }
    );
    const { response, reader } = createStreamingResponse(
      `event: thought\ndata: ${JSON.stringify(thought)}\n\n`
    );
    const cancel = vi.spyOn(reader, 'cancel');
    const releaseLock = vi.spyOn(reader, 'releaseLock');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    );

    const controller = new AbortController();
    controller.abort();
    const onEvent = vi.fn<(event: SSEEvent) => void>();
    const onTransportEnd = vi.fn<(event?: SSETransportEndEvent) => void>();

    await streamConversation(
      { conversation_id: 'conv-stream' },
      { onEvent, onTransportEnd },
      controller.signal
    );

    expect(onEvent).not.toHaveBeenCalled();
    expect(onTransportEnd).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });
});
