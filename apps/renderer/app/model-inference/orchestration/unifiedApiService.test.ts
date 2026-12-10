import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSSEErrorEvent,
  createSSEFinalAnswerChunkEvent,
  createSSEFinalAnswerEvent,
  createSSETransportEndEvent,
  serializeServerSentEventFrame,
  type SSEEvent,
} from '@linnlabs/linnkit/contracts';

const mocks = vi.hoisted(() => ({
  aiSettings: { isProgrammaticallyDisabled: false },
  apiFetch: vi.fn<typeof fetch>(),
  getApiBaseUrl: vi.fn(),
}));

vi.mock('../../../shared/services/aiService/common', () => mocks);
vi.mock('./determineModelId', () => ({ determineModelId: () => 'scripted-model' }));
vi.mock('../../../shared/stores/aiSettings', () => ({
  useAiSettingsStore: () => mocks.aiSettings,
}));
vi.mock('@/domains/model-configuration', () => ({ readPrimaryReasoningEffort: () => undefined }));

import { generateText, generateTextStream } from './unifiedApiService';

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
    type: 'final_answer_reset', id: 'reset-1', timestamp: 1,
    conversation_id: conversationId, turn_id: turnId, answer_id: 'answer-1',
  };
}
function runError(message: string): SSEEvent {
  return createSSEErrorEvent('error-1', conversationId, turnId, message, { error_code: 'llm.auth' });
}

/** 与 Backend writeSse 同形：每个事件一帧；pieces 指定把整段字节切成多少块送达。 */
function respondWith(events: readonly SSEEvent[], pieces = 1): void {
  const bytes = encoder.encode(
    events.map(event => serializeServerSentEventFrame({ event: event.type, data: JSON.stringify(event) })).join(''),
  );
  const size = Math.ceil(bytes.length / pieces);
  mocks.apiFetch.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += size) {
        controller.enqueue(bytes.slice(offset, offset + size));
      }
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
}

const request = { prompt: 'Title for: Plan the launch', conversationId, turn_id: turnId, persist: false };

beforeEach(() => {
  mocks.apiFetch.mockReset();
  mocks.getApiBaseUrl.mockResolvedValue('http://workspace.local');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('两种生成入口复用编辑请求，后台通道与补全提示只随缓冲入口发送', async () => {
  const params = {
    ...request, context_before: null, context_after: '', chunk_index: 0,
    run_lane: 'auxiliary', event_visibility: 'none', intent_confidence: 0,
  } satisfies Parameters<typeof generateText>[0];
  for (const generate of [generateText, generateTextStream]) {
    respondWith([transportEnd('complete')]);
    await generate(params);
  }
  const options = {
    mode: 'agent', promptKey: 'default', model_id: 'scripted-model', persist: false,
    context_after: '', chunk_index: 0, turn_id: turnId,
  };
  const expectedOptions = [
    { ...options, run_lane: 'auxiliary', event_visibility: 'none', intentConfidence: 0 }, options,
  ];
  for (const [index, [url, init]] of mocks.apiFetch.mock.calls.entries()) {
    expect(url).toBe('http://workspace.local/api/v1/conversation/next');
    expect(typeof init?.body).toBe('string');
    expect(JSON.parse(String(init?.body))).toEqual({
      conversation_id: conversationId,
      new_events: [{ type: 'user_input', source: 'editor', turn_id: turnId, content: request.prompt, timestamp: expect.any(Number) }],
      options: expectedOptions[index],
    });
  }
  expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
});

describe('一次性生成 generateText', () => {
  it('Host 以 complete 收尾时返回最终回答；事件名与数据行被网络切开也不丢', async () => {
    respondWith([chunk(0, 'Launch'), chunk(1, ' plan'), finalAnswer('Launch plan'), transportEnd('complete')], 7);

    await expect(generateText(request)).resolves.toEqual({ generated_text: 'Launch plan' });
  });

  it('运行报错时抛出后端的错误信息，不返回空文字', async () => {
    respondWith([runError('Invalid API key'), transportEnd('error', 'Invalid API key')]);

    await expect(generateText(request)).rejects.toThrow('Invalid API key');
  });

  it('后端没收尾就关流（运行尚未接纳就失败）时抛错', async () => {
    respondWith([]);

    await expect(generateText(request)).rejects.toThrow('closed before transport_end');
  });
});

describe('流式生成 generateTextStream', () => {
  it('取得本地 API 地址失败后恢复编辑器补全，并向调用方报告一次错误', async () => {
    const unavailable = new Error('本地 API 尚未就绪');
    mocks.getApiBaseUrl.mockImplementationOnce(async () => {
      expect(mocks.aiSettings.isProgrammaticallyDisabled).toBe(true);
      throw unavailable;
    });
    const onError = vi.fn();
    await expect(generateTextStream(request, { onError })).rejects.toThrow(unavailable.message);
    expect(onError).toHaveBeenCalledExactlyOnceWith(unavailable);
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(mocks.aiSettings.isProgrammaticallyDisabled).toBe(false);
  });

  it('成功时逐段回调正文，收尾后回调一次 onStreamEnd', async () => {
    respondWith([chunk(0, 'Hello'), chunk(1, ' world'), finalAnswer('Hello world'), transportEnd('complete')], 5);
    const chunks: string[] = [];
    const onStreamEnd = vi.fn();
    const onError = vi.fn();

    await generateTextStream(request, { onTextChunk: text => chunks.push(text), onStreamEnd, onError });

    expect(chunks.join('')).toBe('Hello world');
    expect(onStreamEnd).toHaveBeenCalledTimes(1);
    expect(onStreamEnd.mock.calls[0]?.[0]).toMatchObject({ type: 'final_answer', content: 'Hello world' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('模型重试撤回已发出的分片时通知调用方，调用方最终只留下重试后的正文', async () => {
    respondWith([chunk(0, '作废的'), chunk(1, '半句'), answerReset(), chunk(2, '重试后的回答'), finalAnswer('重试后的回答'), transportEnd('complete')], 3);
    let text = '';

    await generateTextStream(request, {
      onTextChunk: piece => { text += piece; },
      onTextReset: () => { text = ''; },
    });

    expect(text).toBe('重试后的回答');
  });

  it('运行报错时回调 onError 并抛错，不回调 onStreamEnd', async () => {
    respondWith([chunk(0, 'Partial'), runError('Rate limited'), transportEnd('error', 'Rate limited')]);
    const onStreamEnd = vi.fn();
    const onError = vi.fn();

    await expect(generateTextStream(request, { onStreamEnd, onError })).rejects.toThrow('Rate limited');

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0]?.[0] as Error).message).toBe('Rate limited');
    expect(onStreamEnd).not.toHaveBeenCalled();
  });

  it('取消时抛 AbortError，不当成失败回调 onError', async () => {
    respondWith([chunk(0, 'Hello'), transportEnd('complete')]);
    const controller = new AbortController();
    controller.abort('user stopped');
    const onError = vi.fn();

    await expect(generateTextStream(request, { onError }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(onError).not.toHaveBeenCalled();
  });
});
