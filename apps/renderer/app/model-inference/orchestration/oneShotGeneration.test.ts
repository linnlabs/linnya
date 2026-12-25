// @vitest-environment jsdom
import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ONE_SHOT_GENERATION_PATH,
  OneShotGenerationRequestSchema,
  PromptKeys,
  type OneShotGenerationEvent,
} from '@app/schemas';
import { serializeServerSentEventFrame } from '@linnlabs/linnkit/contracts';
import {
  clearLocalizationRegistryForTest,
  registerMessageCatalogs,
  useLocalizationStore,
} from '@app/localization';
import {
  setAuxiliaryModelMode,
  setAuxiliaryModelPurposeBinding,
  setModelPurposeBinding,
  setPrimaryReasoningEffort,
  startModelCatalogLifecycle,
  stopModelCatalogLifecycle,
  type ModelCatalogItem,
} from '@/domains/model-configuration';
import { MODEL_INFERENCE_MESSAGE_CATALOG, MODEL_INFERENCE_MESSAGE_FALLBACKS } from '../definitions/modelInferenceMessageCatalog';
import { OneShotGenerationError, isOneShotModelUnavailableError } from '../definitions/oneShotGeneration';
import { describeOneShotFailure } from '../functions/describeOneShotFailure';
import { runOneShot, streamOneShot } from './oneShotGeneration';

const harness = vi.hoisted(() => ({
  apiFetch: vi.fn<typeof fetch>(),
  getApiBaseUrl: vi.fn<() => Promise<string>>(),
  catalogModels: [] as ModelCatalogItem[],
  oneShotResponse: vi.fn<() => Promise<Response>>(),
}));

vi.mock('../../../shared/services/aiService/common', () => ({
  apiFetch: harness.apiFetch,
  getApiBaseUrl: harness.getApiBaseUrl,
}));

vi.mock('@shared/services/localApiClient', () => ({
  apiFetch: harness.apiFetch,
  getApiBaseUrl: harness.getApiBaseUrl,
}));

const encoder = new TextEncoder();

function chatModel(id: string, reasoning?: ModelCatalogItem['reasoning']): ModelCatalogItem {
  return {
    id,
    catalog_source: 'user',
    capabilities: ['chat'],
    ui_visibility: ['chat'],
    ...(reasoning ? { reasoning } : {}),
  };
}

async function loadCatalog(models: readonly ModelCatalogItem[]): Promise<void> {
  harness.catalogModels = [...models];
  await startModelCatalogLifecycle();
}

function respondWithOneShotEvents(
  events: readonly OneShotGenerationEvent[],
  pieces = 1,
): void {
  const bytes = encoder.encode(
    events
      .map(event => serializeServerSentEventFrame({ event: event.type, data: JSON.stringify(event) }))
      .join(''),
  );
  const size = Math.max(1, Math.ceil(bytes.length / pieces));
  harness.oneShotResponse.mockResolvedValue(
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

function oneShotRequests(): readonly { url: string; body: Record<string, unknown> }[] {
  return harness.apiFetch.mock.calls
    .filter(([url]) => String(url).endsWith(ONE_SHOT_GENERATION_PATH))
    .map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }));
}

function createPersistedPinia() {
  const pinia = createPinia();
  pinia.use(createPersistedState());
  createApp({}).use(pinia);
  setActivePinia(pinia);
  return pinia;
}

describe('一次性 AI 调用统一入口（runOneShot / streamOneShot）', () => {
  beforeEach(() => {
    localStorage.clear();
    clearLocalizationRegistryForTest();
    registerMessageCatalogs(MODEL_INFERENCE_MESSAGE_CATALOG);
    createPersistedPinia();
    vi.stubGlobal('electronAPI', undefined);
    Object.defineProperty(window, 'electronAPI', {
      value: { on: vi.fn(() => vi.fn()) },
      configurable: true,
      writable: true,
    });
    harness.catalogModels = [];
    harness.getApiBaseUrl.mockReset().mockResolvedValue('http://workspace.local');
    harness.oneShotResponse.mockReset();
    harness.apiFetch.mockReset().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/v1/models')) {
        return Response.json({ models: harness.catalogModels });
      }
      return await harness.oneShotResponse();
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    stopModelCatalogLifecycle();
    clearLocalizationRegistryForTest();
    vi.restoreAllMocks();
  });

  it('五个用途各自发出符合线上合同的请求体，且模型与思考强度在统一入口按 model-configuration 用途登记表解析', async () => {
    await loadCatalog([
      chatModel('primary-pro', { supported_efforts: ['off', 'low', 'high'], default_effort: 'high' }),
      chatModel('fast-complete'),
      chatModel('translator-model'),
      chatModel('title-mini', { supported_efforts: ['high', 'medium'], default_effort: 'high' }),
    ]);
    setModelPurposeBinding('primary', 'primary-pro');
    setPrimaryReasoningEffort('high');
    setAuxiliaryModelPurposeBinding(PromptKeys.AUTOCOMPLETE, 'fast-complete');
    setAuxiliaryModelPurposeBinding(PromptKeys.TRANSLATION, 'translator-model');
    setAuxiliaryModelPurposeBinding(PromptKeys.CONVERSATION_TITLE, 'title-mini');

    respondWithOneShotEvents([{ type: 'result', text: '补全建议', truncated: false }]);
    await expect(
      runOneShot(PromptKeys.AUTOCOMPLETE, {
        contextBefore: '今天我们讨论了',
        contextAfter: '下一步计划。',
        completionLengthHint: 'Output 2-3 sentences.',
        recentRejections: [{ suggestionText: '无关内容', userContinuedWith: '架构' }],
        intent: { key: 'continue_paragraph', confidence: 0.9, constraints: ['保持正式'] },
        behaviorSummary: { totalEvents: 12, totalInsertedChars: 40, totalDeletedChars: 2 },
      }),
    ).resolves.toBe('补全建议');

    respondWithOneShotEvents([{ type: 'result', text: '正文段落', truncated: false }]);
    await expect(
      streamOneShot(PromptKeys.WRITING, {
        instruction: '总结要点',
        contextBefore: '前文',
        contextAfter: '后文',
      }),
    ).resolves.toBe('正文段落');

    respondWithOneShotEvents([{ type: 'result', text: '00:00:00 Hello', truncated: false }]);
    await expect(
      streamOneShot(PromptKeys.TRANSLATION, {
        text: '00:00:00 你好',
        targetLanguage: 'English',
        glossary: { 灵芽: 'Linnya' },
      }),
    ).resolves.toBe('00:00:00 Hello');

    respondWithOneShotEvents([{ type: 'result', text: '会议纪要', truncated: false }]);
    await expect(
      streamOneShot(PromptKeys.AUDIO_SUMMARY, {
        transcript: '00:00:00 讨论发布计划',
        userNotes: '重点关注时间表',
      }),
    ).resolves.toBe('会议纪要');

    respondWithOneShotEvents([{ type: 'result', text: '发布计划', truncated: false }]);
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '帮我制定下周发布计划' }),
    ).resolves.toBe('发布计划');

    const requests = oneShotRequests();
    expect(requests).toHaveLength(5);
    for (const req of requests) {
      expect(req.url).toBe(`http://workspace.local${ONE_SHOT_GENERATION_PATH}`);
      expect(() => OneShotGenerationRequestSchema.parse(req.body)).not.toThrow();
    }

    expect(requests[0]?.body).toEqual({
      purpose: PromptKeys.AUTOCOMPLETE,
      modelId: 'fast-complete',
      input: {
        contextBefore: '今天我们讨论了',
        contextAfter: '下一步计划。',
        completionLengthHint: 'Output 2-3 sentences.',
        recentRejections: [{ suggestionText: '无关内容', userContinuedWith: '架构' }],
        intent: { key: 'continue_paragraph', confidence: 0.9, constraints: ['保持正式'] },
        behaviorSummary: { totalEvents: 12, totalInsertedChars: 40, totalDeletedChars: 2 },
      },
    });
    expect(requests[1]?.body).toEqual({
      purpose: PromptKeys.WRITING,
      modelId: 'primary-pro',
      reasoningEffort: 'high',
      input: {
        instruction: '总结要点',
        contextBefore: '前文',
        contextAfter: '后文',
      },
    });
    expect(requests[2]?.body).toEqual({
      purpose: PromptKeys.TRANSLATION,
      modelId: 'translator-model',
      reasoningEffort: 'high',
      input: {
        text: '00:00:00 你好',
        targetLanguage: 'English',
        glossary: { 灵芽: 'Linnya' },
      },
    });
    expect(requests[3]?.body).toEqual({
      purpose: PromptKeys.AUDIO_SUMMARY,
      modelId: 'primary-pro',
      reasoningEffort: 'high',
      input: {
        transcript: '00:00:00 讨论发布计划',
        userNotes: '重点关注时间表',
      },
    });
    // 对话标题采用 lowest_supported：不沿用主模型 high，而是取所选标题模型的最低档 medium。
    expect(requests[4]?.body).toEqual({
      purpose: PromptKeys.CONVERSATION_TITLE,
      modelId: 'title-mini',
      reasoningEffort: 'medium',
      input: { userText: '帮我制定下周发布计划' },
    });
  });

  it('没有可用的对话模型时在发请求前给出明确中英文错误', async () => {
    await loadCatalog([]);
    const complete = () =>
      runOneShot(PromptKeys.AUTOCOMPLETE, {
        contextBefore: '前文',
        contextAfter: '',
        completionLengthHint: 'Output 2-3 sentences.',
      });
    const failure = await complete().catch((error: unknown) => error);
    expect(isOneShotModelUnavailableError(failure)).toBe(true);
    expect(failure).toMatchObject({
      name: 'OneShotGenerationError',
      kind: 'model_unavailable',
      code: 'one_shot.model_not_configured',
      purpose: PromptKeys.AUTOCOMPLETE,
      message: '暂无可用模型，请先在设置的“对话模型”中添加模型。',
    });

    useLocalizationStore().setCurrentLocale('en-US');
    await expect(complete()).rejects.toMatchObject({
      message: 'No model is available. Add one under Chat Models in Settings first.',
    });
    expect(oneShotRequests()).toHaveLength(0);
  });

  it('使用推荐的配置时请求发给主模型；关掉后恢复原来逐项选过的模型', async () => {
    await loadCatalog([
      chatModel('primary-pro', { supported_efforts: ['off', 'high'], default_effort: 'high' }),
      chatModel('fast-complete'),
      chatModel('translator-model'),
    ]);
    setModelPurposeBinding('primary', 'primary-pro');
    setPrimaryReasoningEffort('high');
    const sendBoth = async (): Promise<unknown[]> => {
      const sent = oneShotRequests().length;
      respondWithOneShotEvents([{ type: 'result', text: 'ok', truncated: false }]);
      await runOneShot(PromptKeys.AUTOCOMPLETE, {
        contextBefore: '前文',
        contextAfter: '',
        completionLengthHint: 'Output 2-3 sentences.',
      });
      respondWithOneShotEvents([{ type: 'result', text: 'ok', truncated: false }]);
      await streamOneShot(PromptKeys.TRANSLATION, { text: '你好', targetLanguage: 'English' });
      return oneShotRequests()
        .slice(sent)
        .map(({ body }) => [body.purpose, body.modelId, body.reasoningEffort]);
    };
    // 自动补全要跟上打字，用主模型时也取它最低的思考档。
    const viaPrimary = [
      [PromptKeys.AUTOCOMPLETE, 'primary-pro', 'off'],
      [PromptKeys.TRANSLATION, 'primary-pro', 'high'],
    ];
    expect(await sendBoth()).toEqual(viaPrimary);

    setAuxiliaryModelPurposeBinding(PromptKeys.AUTOCOMPLETE, 'fast-complete');
    setAuxiliaryModelPurposeBinding(PromptKeys.TRANSLATION, 'translator-model');
    const viaOwnSelection = [
      [PromptKeys.AUTOCOMPLETE, 'fast-complete', undefined],
      [PromptKeys.TRANSLATION, 'translator-model', 'high'],
    ];
    expect(await sendBoth()).toEqual(viaOwnSelection);

    setAuxiliaryModelMode('recommended');
    expect(await sendBoth()).toEqual(viaPrimary);
    setAuxiliaryModelMode('custom');
    expect(await sendBoth()).toEqual(viaOwnSelection);
  });

  it('流式读取正确处理跨分片切帧、分片回调并以 result.text 作为最终结果', async () => {
    await loadCatalog([chatModel('primary-pro')]);
    setModelPurposeBinding('primary', 'primary-pro');

    respondWithOneShotEvents(
      [
        { type: 'delta', text: '  整理的' },
        { type: 'delta', text: '正文  ' },
        { type: 'result', text: '整理的正文', truncated: false },
      ],
      11,
    );

    const events: string[] = [];
    const finalText = await streamOneShot(
      PromptKeys.WRITING,
      { instruction: '润色', contextBefore: '', contextAfter: '' },
      {
        onDelta: piece => events.push(`delta:${piece}`),
      },
    );

    expect(events).toEqual([
      'delta:  整理的',
      'delta:正文  ',
    ]);
    // 最终返回值以整理后的 result.text 为准，不以原始 delta 拼接为准。
    expect(finalText).toBe('整理的正文');
  });

  it('流内 failure、无终态提前断开、协议错帧和 HTTP 错误都会抛出 OneShotGenerationError', async () => {
    await loadCatalog([chatModel('primary-pro')]);
    setModelPurposeBinding('primary', 'primary-pro');

    respondWithOneShotEvents([
      { type: 'delta', text: '半截' },
      { type: 'failure', kind: 'provider', code: 'llm.rate_limit', message: 'Rate limited' },
    ]);
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }),
    ).rejects.toMatchObject({
      name: 'OneShotGenerationError',
      kind: 'provider',
      code: 'llm.rate_limit',
      message: 'Rate limited',
    });

    // 没有 result 或 failure 就断开算失败
    respondWithOneShotEvents([{ type: 'delta', text: '不完整' }]);
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }),
    ).rejects.toMatchObject({
      kind: 'protocol',
      code: 'one_shot.unexpected_eof',
    });

    // 事件名与 payload type 不一致算协议失败
    harness.oneShotResponse.mockResolvedValue(
      new Response(
        serializeServerSentEventFrame({
          event: 'delta',
          data: JSON.stringify({ type: 'result', text: '错位', truncated: false }),
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }),
    ).rejects.toMatchObject({
      kind: 'protocol',
      code: 'one_shot.event_name_mismatch',
    });

    // HTTP 非 2xx 解析错误体
    harness.oneShotResponse.mockResolvedValue(
      new Response(
        JSON.stringify({ kind: 'model_unavailable', code: 'model.missing', message: '模型已下线' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }),
    ).rejects.toMatchObject({
      kind: 'model_unavailable',
      code: 'model.missing',
      message: '模型已下线',
    });
  });

  it('调用前取消不发请求，首帧回调取消后不交付同一分块的后续正文', async () => {
    await loadCatalog([chatModel('primary-pro')]);
    setModelPurposeBinding('primary', 'primary-pro');

    const preAborted = new AbortController();
    preAborted.abort('already stopped');
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(oneShotRequests()).toHaveLength(0);

    // 模拟流读取中途取消
    const midStreamController = new AbortController();
    const cancelSpy = vi.fn();
    harness.oneShotResponse.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                serializeServerSentEventFrame({
                  event: 'delta',
                  data: JSON.stringify({ type: 'delta', text: '第一段' }),
                }) + serializeServerSentEventFrame({
                  event: 'delta',
                  data: JSON.stringify({ type: 'delta', text: '第二段' }),
                }),
              ),
            );
          },
          cancel() {
            cancelSpy();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const deltas: string[] = [];
    await expect(
      streamOneShot(
        PromptKeys.WRITING,
        { instruction: '继续写', contextBefore: '', contextAfter: '' },
        {
          signal: midStreamController.signal,
          onDelta: text => {
            deltas.push(text);
            midStreamController.abort('user cancelled');
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(deltas).toEqual(['第一段']);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('读取 HTTP 错误响应体时取消，按 AbortError 结束', async () => {
    await loadCatalog([chatModel('primary-pro')]);
    setModelPurposeBinding('primary', 'primary-pro');
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull(reader) {
        controller.abort('用户取消');
        reader.error(new TypeError('terminated'));
      },
    }, { highWaterMark: 0 });
    harness.oneShotResponse.mockResolvedValue(new Response(body, { status: 503 }));
    await expect(runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('HTTP 200 后流读取中途断开归类为 transport，并投影为网络中断提示；回调抛错与协议错保持原样', async () => {
    await loadCatalog([chatModel('primary-pro')]);
    setModelPurposeBinding('primary', 'primary-pro');

    // 1) 首帧正常到达，随后底层流读取抛原生 TypeError（模拟 HTTP 200 后断流）
    let pulls = 0;
    harness.oneShotResponse.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            if (pulls === 1) {
              controller.enqueue(
                encoder.encode(
                  serializeServerSentEventFrame({
                    event: 'delta',
                    data: JSON.stringify({ type: 'delta', text: '半段' }),
                  }),
                ),
              );
              return;
            }
            controller.error(new TypeError('terminated'));
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const deltas: string[] = [];
    let caughtDisconnect: unknown;
    try {
      await streamOneShot(
        PromptKeys.WRITING,
        { instruction: '续写', contextBefore: '', contextAfter: '' },
        { onDelta: text => deltas.push(text) },
      );
    } catch (error) {
      caughtDisconnect = error;
    }

    expect(deltas).toEqual(['半段']);
    expect(caughtDisconnect).toBeInstanceOf(OneShotGenerationError);
    expect(caughtDisconnect).toMatchObject({
      kind: 'transport',
      code: 'one_shot.stream_interrupted',
      purpose: PromptKeys.WRITING,
    });
    expect(describeOneShotFailure(caughtDisconnect)).toBe(
      MODEL_INFERENCE_MESSAGE_FALLBACKS['modelInference.oneShot.failure.connectionLost'],
    );

    // 2) 调用方回调自己抛出 TypeError：原样透传，不能误归为传输失败
    respondWithOneShotEvents([
      { type: 'delta', text: '触发回调异常' },
      { type: 'result', text: '触发回调异常', truncated: false },
    ]);
    const callbackError = new TypeError('consumer state mismatch');
    let caughtCallbackError: unknown;
    try {
      await streamOneShot(
        PromptKeys.WRITING,
        { instruction: '续写', contextBefore: '', contextAfter: '' },
        {
          onDelta: () => {
            throw callbackError;
          },
        },
      );
    } catch (error) {
      caughtCallbackError = error;
    }
    expect(caughtCallbackError).toBe(callbackError);
    expect(caughtCallbackError).not.toBeInstanceOf(OneShotGenerationError);

    // 3) 协议 JSON 错误保持 protocol，不误归为传输失败
    harness.oneShotResponse.mockResolvedValue(
      new Response(
        serializeServerSentEventFrame({ event: 'delta', data: '{not-json' }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    await expect(
      runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '测试' }),
    ).rejects.toMatchObject({
      kind: 'protocol',
      code: 'one_shot.invalid_json',
    });
  });

  it('升级前已保存在 localStorage key "models" 里的五个用途模型选择继续有效', async () => {
    localStorage.setItem(
      'models',
      JSON.stringify({
        primaryModelId: 'saved-primary',
        primaryReasoningEffort: 'low',
        primaryReasoningEffortsByModelId: { 'saved-primary': 'low' },
        auxiliaryModelIds: {
          autocomplete: 'saved-autocomplete',
          writing: 'saved-writing',
          translation: 'saved-translation',
          audio_summary: 'saved-summary',
          conversation_title: 'saved-title',
        },
      }),
    );

    // 重新建立 Pinia 实例模拟应用重启 / 升级后恢复持久化状态
    stopModelCatalogLifecycle();
    createPersistedPinia();
    await loadCatalog([
      chatModel('saved-primary'),
      chatModel('saved-autocomplete'),
      chatModel('saved-writing'),
      chatModel('saved-translation'),
      chatModel('saved-summary'),
      chatModel('saved-title', { supported_efforts: ['off', 'high'], default_effort: 'high' }),
    ]);

    const cases: Array<() => Promise<string>> = [
      () =>
        runOneShot(PromptKeys.AUTOCOMPLETE, {
          contextBefore: 'a',
          contextAfter: '',
          completionLengthHint: 'Output 2-3 sentences.',
        }),
      () =>
        streamOneShot(PromptKeys.WRITING, {
          instruction: '写一段',
          contextBefore: '',
          contextAfter: '',
        }),
      () =>
        streamOneShot(PromptKeys.TRANSLATION, {
          text: '00:00:00 你好',
          targetLanguage: 'English',
        }),
      () =>
        streamOneShot(PromptKeys.AUDIO_SUMMARY, {
          transcript: '00:00:00 内容',
        }),
      () =>
        runOneShot(PromptKeys.CONVERSATION_TITLE, {
          userText: '新对话标题',
        }),
    ];

    for (const runCase of cases) {
      respondWithOneShotEvents([{ type: 'result', text: 'ok', truncated: false }]);
      await runCase();
    }

    expect(oneShotRequests().map(req => [req.body.purpose, req.body.modelId, req.body.reasoningEffort])).toEqual([
      [PromptKeys.AUTOCOMPLETE, 'saved-autocomplete', undefined],
      [PromptKeys.WRITING, 'saved-writing', 'low'],
      [PromptKeys.TRANSLATION, 'saved-translation', 'low'],
      [PromptKeys.AUDIO_SUMMARY, 'saved-summary', 'low'],
      [PromptKeys.CONVERSATION_TITLE, 'saved-title', 'off'],
    ]);
  });
});

// 编译期类型守卫：用途写错、缺少必填字段或传入非合同字段必须在类型检查时报错。
export function verifyOneShotTypeSafety(): void {
  // @ts-expect-error review 是 Agent 用途，不能进入一次性入口
  void runOneShot('review', { userText: 'x' });
  // @ts-expect-error writing 缺少 contextBefore 与 contextAfter
  void streamOneShot(PromptKeys.WRITING, { instruction: '写一段' });
  // @ts-expect-error translation 缺少 targetLanguage
  void streamOneShot(PromptKeys.TRANSLATION, { text: '你好' });
  // @ts-expect-error 业务调用方不能在 input 里传 modelId
  void runOneShot(PromptKeys.CONVERSATION_TITLE, { userText: '标题', modelId: 'gpt' });
}
