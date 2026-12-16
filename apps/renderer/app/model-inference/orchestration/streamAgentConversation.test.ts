import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptKeys } from '@app/schemas';
import {
  createSSEErrorEvent,
  createSSEFinalAnswerChunkEvent,
  createSSEFinalAnswerEvent,
  createSSETransportEndEvent,
  serializeServerSentEventFrame,
  type SSEEvent,
} from '@linnlabs/linnkit/contracts';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn<typeof fetch>(),
  getApiBaseUrl: vi.fn<() => Promise<string>>(),
  determineModelId: vi.fn<(promptKey: string) => string | null>(),
  readPrimaryReasoningEffort: vi.fn<() => 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | null>(),
}));

vi.mock('../../../shared/services/aiService/common', () => ({
  apiFetch: mocks.apiFetch,
  getApiBaseUrl: mocks.getApiBaseUrl,
}));
vi.mock('./determineModelId', () => ({
  determineModelId: mocks.determineModelId,
}));
vi.mock('@/domains/model-configuration', () => ({
  readPrimaryReasoningEffort: mocks.readPrimaryReasoningEffort,
}));

import { GenerationStreamError } from '../definitions/generationStream';
import { MODEL_INFERENCE_MESSAGE_FALLBACKS } from '../definitions/modelInferenceMessageCatalog';
import { describeGenerationStreamFailure } from '../functions/describeOneShotFailure';
import { streamAgentRun, type AgentRunRequest } from './streamAgentConversation';

const conversationId = 'conversation-1';
const turnId = 'turn-1';
const encoder = new TextEncoder();

function chunk(seq: number, text: string): SSEEvent {
  return createSSEFinalAnswerChunkEvent(`chunk-${seq}`, conversationId, turnId, 'answer-1', seq, text);
}
function finalAnswer(content: string): SSEEvent {
  return createSSEFinalAnswerEvent('answer-1', conversationId, turnId, content, { completion_reason: 'terminal' });
}
function transportEnd(reason: 'complete' | 'error', reasonMessage?: string): SSEEvent {
  return createSSETransportEndEvent('end-1', conversationId, turnId, {
    execution_id: 'exec-1',
    reason,
    ...(reasonMessage ? { reason_message: reasonMessage } : {}),
  });
}
function answerReset(): SSEEvent {
  return {
    type: 'final_answer_reset',
    id: 'reset-1',
    timestamp: 1,
    conversation_id: conversationId,
    turn_id: turnId,
    answer_id: 'answer-1',
  };
}
function runError(message: string): SSEEvent {
  return createSSEErrorEvent('error-1', conversationId, turnId, message, { error_code: 'llm.auth' });
}

function respondWith(events: readonly SSEEvent[], pieces = 1): void {
  const bytes = encoder.encode(
    events.map(event => serializeServerSentEventFrame({ event: event.type, data: JSON.stringify(event) })).join(''),
  );
  const size = Math.max(1, Math.ceil(bytes.length / pieces));
  mocks.apiFetch.mockResolvedValue(
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let offset = 0; offset < bytes.length; offset += size) {
            controller.enqueue(bytes.slice(offset, offset + size));
          }
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    ),
  );
}

const reviewRequest: AgentRunRequest = {
  prompt: '请审阅 document_fragment 并创建批注',
  promptKey: PromptKeys.REVIEW,
  enableTools: true,
  persist: false,
  historyMode: 'isolated',
  documentFragment: '[#b1] 第一段内容',
  reviewRunId: 'review-run-1',
  agentId: 'logicCheck',
  chunkIndex: 0,
  totalChunks: 2,
  reviewBackground: '技术方案评审',
  reviewGoal: '检查逻辑漏洞',
};

describe('独立 Agent 流式入口 streamAgentRun', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset();
    mocks.getApiBaseUrl.mockReset().mockResolvedValue('http://workspace.local');
    mocks.determineModelId.mockReset().mockReturnValue('review-model');
    mocks.readPrimaryReasoningEffort.mockReset().mockReturnValue('medium');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('只发送 Agent 运行所需字段到 /api/v1/conversation/next，不含任何一次性用途字段', async () => {
    respondWith([finalAnswer('ok'), transportEnd('complete')]);

    await streamAgentRun(reviewRequest);

    expect(mocks.determineModelId).toHaveBeenCalledWith(PromptKeys.REVIEW);
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.apiFetch.mock.calls[0] ?? [];
    expect(url).toBe('http://workspace.local/api/v1/conversation/next');
    expect(JSON.parse(String(init?.body))).toEqual({
      new_events: [
        {
          type: 'user_input',
          source: 'editor',
          content: reviewRequest.prompt,
          timestamp: expect.any(Number),
        },
      ],
      options: {
        mode: 'agent',
        promptKey: PromptKeys.REVIEW,
        model_id: 'review-model',
        reasoning_effort: 'medium',
        enableTools: true,
        persist: false,
        history_mode: 'isolated',
        document_fragment: '[#b1] 第一段内容',
        review_run_id: 'review-run-1',
        agent_id: 'logicCheck',
        chunk_index: 0,
        total_chunks: 2,
        review_background: '技术方案评审',
        review_goal: '检查逻辑漏洞',
      },
    });
  });

  it('共用 SSE 分帧读取跨块事件，支持分片、撤回和正常收尾回调', async () => {
    respondWith(
      [
        chunk(0, '作废'),
        answerReset(),
        chunk(1, '审阅'),
        chunk(2, '完成'),
        finalAnswer('审阅完成'),
        transportEnd('complete'),
      ],
      7,
    );

    let text = '';
    const onOpen = vi.fn();
    const onStreamEnd = vi.fn();
    const onError = vi.fn();

    await streamAgentRun(reviewRequest, {
      onOpen,
      onTextChunk: piece => {
        text += piece;
      },
      onTextReset: () => {
        text = '';
      },
      onStreamEnd,
      onError,
    });

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(text).toBe('审阅完成');
    expect(onStreamEnd).toHaveBeenCalledTimes(1);
    expect(onStreamEnd.mock.calls[0]?.[0]).toMatchObject({ type: 'final_answer', content: '审阅完成' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('运行报错或无 transport_end 收尾时回调 onError 并抛错，不回调 onStreamEnd', async () => {
    respondWith([chunk(0, 'Partial'), runError('Rate limited'), transportEnd('error', 'Rate limited')]);
    const onStreamEnd = vi.fn();
    const onError = vi.fn();

    await expect(streamAgentRun(reviewRequest, { onStreamEnd, onError })).rejects.toThrow('Rate limited');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onStreamEnd).not.toHaveBeenCalled();

    onError.mockReset();
    respondWith([]);
    await expect(streamAgentRun(reviewRequest, { onStreamEnd, onError })).rejects.toThrow('closed before transport_end');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onStreamEnd).not.toHaveBeenCalled();
  });

  it('取消时抛 AbortError，不当成失败回调 onError', async () => {
    respondWith([chunk(0, 'Hello'), transportEnd('complete')]);
    const controller = new AbortController();
    controller.abort('user stopped');
    const onError = vi.fn();

    await expect(streamAgentRun(reviewRequest, { onError }, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('HTTP 200 后流读取断开归类为 transport_error，并给出网络中断提示；协议错与回调错各自保持原样', async () => {
    let pulls = 0;
    mocks.apiFetch.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            if (pulls === 1) {
              const first = chunk(0, '部分结果');
              controller.enqueue(
                encoder.encode(
                  serializeServerSentEventFrame({ event: first.type, data: JSON.stringify(first) }),
                ),
              );
              return;
            }
            controller.error(new TypeError('network interrupted'));
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const onError = vi.fn();
    const onStreamEnd = vi.fn();
    let caughtDisconnect: unknown;
    try {
      await streamAgentRun(reviewRequest, { onError, onStreamEnd });
    } catch (error) {
      caughtDisconnect = error;
    }

    expect(caughtDisconnect).toBeInstanceOf(GenerationStreamError);
    expect(caughtDisconnect).toMatchObject({ code: 'transport_error' });
    expect(onError).toHaveBeenCalledWith(caughtDisconnect);
    expect(onStreamEnd).not.toHaveBeenCalled();
    expect(describeGenerationStreamFailure(caughtDisconnect)).toBe(
      MODEL_INFERENCE_MESSAGE_FALLBACKS['modelInference.oneShot.failure.connectionLost'],
    );

    // 协议错误保持 code='protocol'，不误归为 transport_error
    onError.mockReset();
    mocks.apiFetch.mockResolvedValue(
      new Response(
        serializeServerSentEventFrame({ event: 'final_answer_chunk', data: '{broken' }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    await expect(streamAgentRun(reviewRequest, { onError })).rejects.toMatchObject({
      name: 'GenerationStreamError',
      code: 'protocol',
    });
    expect(onError).toHaveBeenCalledTimes(1);

    // 调用方回调抛出的 TypeError 原样透传，不误归为传输失败也不触发 onError
    onError.mockReset();
    respondWith([chunk(0, 'hello'), finalAnswer('hello'), transportEnd('complete')]);
    const callbackError = new TypeError('review callback bug');
    let caughtCallbackError: unknown;
    try {
      await streamAgentRun(reviewRequest, {
        onTextChunk: () => {
          throw callbackError;
        },
        onError,
      });
    } catch (error) {
      caughtCallbackError = error;
    }
    expect(caughtCallbackError).toBe(callbackError);
    expect(caughtCallbackError).not.toBeInstanceOf(GenerationStreamError);
    expect(onError).not.toHaveBeenCalled();
  });

  it('fetch 断网归类为 transport_error，HTTP 非 2xx 保留结构化错误码', async () => {
    mocks.apiFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const onError = vi.fn();
    await expect(streamAgentRun(reviewRequest, { onError })).rejects.toMatchObject({
      name: 'GenerationStreamError',
      code: 'transport_error',
    });
    expect(onError).toHaveBeenCalledTimes(1);

    onError.mockReset();
    mocks.apiFetch.mockResolvedValue(
      new Response(
        JSON.stringify({ error_code: 'llm.provider_http_401', error: 'bad api key' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    let caughtHttp: unknown;
    try {
      await streamAgentRun(reviewRequest, { onError });
    } catch (error) {
      caughtHttp = error;
    }
    expect(caughtHttp).toBeInstanceOf(GenerationStreamError);
    expect(caughtHttp).toMatchObject({
      code: 'http_error',
      errorCode: 'llm.provider_http_401',
    });
    expect(describeGenerationStreamFailure(caughtHttp)).toContain('拒绝访问');
    expect(describeGenerationStreamFailure(caughtHttp)).not.toContain('bad api key');
  });
});
