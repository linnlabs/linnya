import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import * as databaseModule from 'src/electron-main/services/database';
import { createTextPdf } from 'src/features/parsers/pdfParser/testkit/createTextPdf';
import { LongAudioTranscriptionService, TranscriptionService } from 'src/features/transcription';
import { queueManager } from 'src/infra/task-queue/queues';
import { parsePluginDocument } from 'src/plugin-sdk/backend/documentParsingRuntime';
import { getPluginInferencePort } from 'src/plugin-sdk/backend/inferenceRuntime';
import { Logger } from 'src/shared/logger';
import { createMeteredImageGenerationPort } from '../../image-generation';
import { createPluginCliInferenceSession, createPluginInferencePort } from '../../inference';
import { createInferenceWorkerRequestHandler } from '../../inference/worker-requests/createInferenceWorkerRequestHandler';
import { createMeteredTranscriptionPort } from '../../transcription';

// 只替换供应商网络和模型目录。端口、插件 SDK、解析器、Worker 请求处理和用量表都是正式实现。
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const base = {
  catalog_source: 'default', ui_visibility: [], description: '', display_name: 'Fixture',
} satisfies Partial<ModelConfig>;
const route = { endpoint_id: 'fixture', endpoint_model_id: 'upstream', base_url: 'https://provider.invalid/v1' };

function createModels(): Record<string, ModelConfig> {
  return {
    embedding: {
      ...base, id: 'embedding', model_name: 'upstream', capabilities: ['embedding'],
      token_pricing: { currency: 'USD', unit: 'per_1m_tokens', input: 2 },
      embedding_route: {
        ...route, api_surface: 'openai_embeddings', capability_id: 'ai-sdk:openai-compatible-embeddings',
        auth_profile: 'bearer', usage: { response_usage: 'provider_reported_optional' },
      },
    },
    reranking: {
      ...base, id: 'reranking', model_name: 'upstream', capabilities: ['rerank'],
      reranking_route: {
        ...route, api_surface: 'cohere_rerank', capability_id: 'ai-sdk:cohere-compatible-reranking',
        auth_profile: 'bearer', usage: { response_usage: 'provider_reported_optional' },
      },
    },
    image: {
      ...base, id: 'image', model_name: 'upstream', capabilities: ['image_generation'],
      image_generation_route: {
        ...route, api_surface: 'openai_images_generations', capability_id: 'ai-sdk:openai-compatible-image-generation',
        auth_profile: 'bearer', response_format: 'b64_json', max_images_per_call: 1,
      },
      image_generation: { allowed_sizes: ['1024x1024'] },
    },
    ocr: {
      ...base, id: 'ocr', model_name: 'upstream', capabilities: ['document_ocr'],
      document_ocr_route: {
        ...route, base_url: 'https://provider.invalid/layout-parsing',
        api_surface: 'paddle_layout_parsing', capability_id: 'host:paddle-ocr-layout-parsing',
        auth_profile: 'token', mode: 'document_upload', supports_abort_signal: true, attempt_timeout_ms: 5000,
      },
    },
    speech: {
      ...base, id: 'speech', model_name: 'upstream', capabilities: ['audio_transcription'],
      transcription_route: {
        ...route, api_surface: 'openai_audio_transcriptions', capability_id: 'host:openai-audio-transcriptions',
        auth_profile: 'bearer',
      },
    },
  };
}

function answer(url: string, body: unknown): unknown {
  if (url.endsWith('/embeddings')) {
    const { input } = JSON.parse(String(body)) as { input: string[] };
    return {
      data: input.map((_, index) => ({ index, embedding: [1, 2] })),
      usage: { prompt_tokens: 500, total_tokens: 500 },
    };
  }
  if (url.endsWith('/rerank')) {
    return { results: [{ index: 0, relevance_score: 0.9 }], meta: { tokens: { input_tokens: 30 } } };
  }
  if (url.endsWith('/images/generations')) return { created: 1, data: [{ b64_json: png }] };
  if (url.endsWith('/layout-parsing')) {
    return { result: { layoutParsingResults: [{ markdown: { text: '识别出的正文' } }] } };
  }
  if (url.endsWith('/audio/transcriptions')) return { text: '录音正文' };
  throw new Error(`unexpected request ${url}`);
}

let directory: string;
let database: databaseModule.DatabaseService;
let models: Record<string, ModelConfig>;
const provider = vi.fn<typeof fetch>();

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'linnya-metered-calls-'));
  database = new databaseModule.DatabaseService(path.join(directory, 'workspace.sqlite'));
  database.initialize();
  models = createModels();
  vi.spyOn(databaseModule, 'getDatabaseService').mockReturnValue(database);
  vi.spyOn(modelCatalog, 'initialize').mockResolvedValue();
  vi.spyOn(modelCatalog, 'getModel').mockImplementation(id => models[id]);
  vi.spyOn(modelCatalog, 'resolveCredential').mockReturnValue('fixture-secret');
  provider.mockReset();
  provider.mockImplementation(async (input, init) => Response.json(answer(String(input), init?.body)));
  vi.stubGlobal('fetch', provider);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function totals() {
  return database.getDb().prepare('SELECT * FROM one_shot_usage ORDER BY purpose').all();
}
function images() {
  return createMeteredImageGenerationPort(database.getDb(), {
    credentialResolver: { resolve: async () => ({ profile: 'bearer', secret: 'fixture-secret' }) },
  });
}
const purpose = 'example.call';
/** 每种能力各发一次最小请求。转写没有取消信号。 */
const calls: Record<string, (signal?: AbortSignal) => Promise<unknown>> = {
  embedding: signal => getPluginInferencePort().embedding.embed({
    purpose, modelId: 'embedding', values: ['私密正文'], signal,
  }),
  reranking: signal => getPluginInferencePort().reranking.rerank({
    purpose, modelId: 'reranking', query: '私密正文', documents: ['候选'], signal,
  }),
  image: signal => images().generate({
    purpose, modelId: 'image', prompt: '私密正文', shape: { kind: 'size', size: '1024x1024' }, count: 1, signal,
  }),
  ocr: signal => getPluginInferencePort().documentOcr.recognizeDocument({
    purpose, modelId: 'ocr', options: { signal },
    input: { kind: 'image_base64', base64: '私密正文', mimeType: 'image/png', pageNumber: 1 },
  }),
  speech: () => createMeteredTranscriptionPort(database.getDb()).transcribe({
    purpose, modelId: 'speech', audio: new Uint8Array([1]), filename: '/私密正文/meeting.wav',
  }),
};
const capabilities = Object.keys(calls);

describe('图片、向量、重排、文档识别和转写由 Host 记用量', () => {
  it.each(capabilities)('%s 成功和失败各记一次，日志只有用途、模型与错误分类', async capability => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const info = vi.spyOn(Logger.prototype, 'info');
    await calls[capability]();
    provider.mockImplementation(async () => new Response('{"error":{"message":"私密正文"}}', { status: 503 }));
    await expect(calls[capability]()).rejects.toThrow();

    expect(totals()).toMatchObject([{
      purpose, model_id: capability, calls: 2, successes: 1, failures: 1, cancellations: 0,
    }]);
    const ended = info.mock.calls.filter(([, fields]) => inspect(fields).includes(purpose));
    const failed = warn.mock.calls.filter(([, fields]) => inspect(fields).includes(purpose));
    expect(ended).toEqual([[expect.stringMatching(/结束$/), expect.objectContaining({
      purpose, modelId: capability, outcome: 'success', durationMs: expect.any(Number),
    })]]);
    expect(failed).toEqual([[expect.stringMatching(/失败$/), expect.objectContaining({
      purpose, modelId: capability, kind: 'provider', code: 'provider_http_503',
    })]]);
    expect(inspect([ended, failed], { depth: null })).not.toMatch(/私密正文|fixture-secret/);
  });

  it.each(capabilities.filter(name => name !== 'speech'))('%s 请求途中取消记为取消，开始前已取消不请求也不记', async capability => {
    const controller = new AbortController();
    provider.mockImplementation(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    await expect(calls[capability](controller.signal)).rejects.toThrow();
    await expect(calls[capability](controller.signal)).rejects.toThrow();
    expect(provider).toHaveBeenCalledOnce();
    expect(totals()).toMatchObject([{ calls: 1, successes: 0, failures: 0, cancellations: 1 }]);
  });

  it('模型不存在、缺凭据、向量空间或画面形状不符、用途不合格时没有发出请求，不入账', async () => {
    const { embedding } = getPluginInferencePort();
    await expect(embedding.embed({ purpose, modelId: 'embedding', values: ['a'], expectedSpaceId: 'old' }))
      .rejects.toMatchObject({ code: 'embedding_space_mismatch' });
    await expect(embedding.embed({ purpose: '用户的正文', modelId: 'embedding', values: ['a'] }))
      .rejects.toMatchObject({ code: 'invalid_request', retryable: false });
    await expect(images().generate({
      purpose, modelId: 'image', prompt: 'a', shape: { kind: 'aspect_ratio', aspectRatio: '16:9' }, count: 1,
    })).rejects.toMatchObject({ code: 'image_shape_mismatch' });
    vi.mocked(modelCatalog.resolveCredential).mockReturnValue(undefined);
    for (const capability of capabilities.filter(name => name !== 'image')) await expect(calls[capability]()).rejects.toThrow();
    models = {};
    for (const capability of capabilities) await expect(calls[capability]()).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    expect(totals()).toEqual([]);
  });

  it('向量按模型价格算费用，没有价格时只计次数；分批请求只算一次调用', async () => {
    const { embedding } = getPluginInferencePort();
    const values = Array.from({ length: 2049 }, () => 'a');
    await embedding.embed({ purpose: 'example.priced', modelId: 'embedding', values });
    delete models.embedding.token_pricing;
    await embedding.embed({ purpose: 'example.unpriced', modelId: 'embedding', values: ['a'] });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(totals()).toMatchObject([
      { purpose: 'example.priced', calls: 1, input_tokens: 1000, known_cost_usd: 0.002, unpriced_calls: 0 },
      { purpose: 'example.unpriced', calls: 1, input_tokens: 500, known_cost_usd: null, unpriced_calls: 1 },
    ]);
  });

  it('供应商报了用量但向量不合格时记为失败，token 与费用保留', async () => {
    provider.mockResolvedValue(Response.json({
      data: [{ index: 0, embedding: [] }], usage: { prompt_tokens: 500, total_tokens: 500 },
    }));
    await expect(calls.embedding()).rejects.toMatchObject({ code: 'empty_vector' });
    expect(totals()).toMatchObject([{ calls: 1, failures: 1, input_tokens: 500, known_cost_usd: 0.001 }]);
  });

  it('一次生成三张图分三次请求接口，只记一次，没有 token 时算未计价', async () => {
    const result = await images().generate({
      purpose, modelId: 'image', prompt: '封面', shape: { kind: 'size', size: '1024x1024' }, count: 3,
    });
    expect(result.images).toHaveLength(3);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(totals()).toMatchObject([{ calls: 1, successes: 1, input_tokens: 0, known_cost_usd: null, unpriced_calls: 1 }]);
  });

  it.each(capabilities)('%s 写账失败时按不可重试的失败返回，供应商只被请求一次', async capability => {
    const run = capability === 'speech' ? () => new TranscriptionService(createMeteredTranscriptionPort(database.getDb()))
      .transcribe(new Uint8Array([1]), 'a.wav', {}, 'speech') : calls[capability];
    // 表还在，只有写入失败，请求已经发出。
    database.getDb().exec("CREATE TRIGGER reject_usage BEFORE INSERT ON one_shot_usage BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const failure: unknown = await run().catch((error: unknown) => error);
    expect(failure).toMatchObject({ message: expect.stringContaining('用量没有写入') });
    if (capability !== 'speech') expect(failure).toMatchObject({ retryable: false });
    expect(provider).toHaveBeenCalledOnce();
    expect(totals()).toEqual([]);
  });

  it('PDF 走专用识别模型时按页面识别的用途记账，写账失败后解析器不再重试', async () => {
    const parse = () => {
      const { textGeneration, documentOcr } = getPluginInferencePort();
      return parsePluginDocument({
        bytes: createTextPdf([null]), filename: 'scan.pdf', documentId: 'scan',
        temporaryDirectory: directory, pdfOcrModelId: 'ocr', forceVisionMode: true,
      }, { textGeneration, documentOcr });
    };
    expect((await parse()).blocks[0]?.text).toBe('识别出的正文');
    expect(totals()).toMatchObject([{ purpose: 'pdf_ocr', model_id: 'ocr', calls: 1, successes: 1, unpriced_calls: 1 }]);
    database.getDb().exec("CREATE TRIGGER reject_usage BEFORE INSERT ON one_shot_usage BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await expect(parse()).rejects.toThrow();
    expect(provider).toHaveBeenCalledTimes(2);
  });
});

describe('插件和转写的调用路径', () => {
  it('旧插件不带用途时照常执行并记为 unspecified，Worker 请求与 Backend 直接调用都一样', async () => {
    const inference = getPluginInferencePort();
    const handler = createInferenceWorkerRequestHandler(inference, {
      allowedOperations: new Set(['embed', 'ocr']), modelIds: new Set(['embedding', 'ocr']), inputFiles: [],
    });
    const context = { signal: new AbortController().signal, progress: () => undefined };
    await handler.execute('embed', { modelId: 'embedding', values: ['a'] }, context);
    await handler.execute('ocr', {
      modelId: 'ocr', input: { kind: 'image_base64', base64: 'a', mimeType: 'image/png', pageNumber: 1 },
    }, context);
    const legacy: unknown = { modelId: 'embedding', values: ['a'] };
    await Reflect.apply(inference.embedding.embed, undefined, [legacy]);
    expect(totals()).toMatchObject([
      { purpose: 'unspecified', model_id: 'embedding', calls: 2, successes: 2 },
      { purpose: 'unspecified', model_id: 'ocr', calls: 1, successes: 1 },
    ]);
  });

  it('插件命令行里的向量调用同样入账', async () => {
    const session = createPluginCliInferenceSession({
      inference: createPluginInferencePort(database.getDb()), operations: ['embed'], signal: new AbortController().signal,
    });
    await session.inference.embedding.embed({ purpose: 'example.cli', modelId: 'embedding', values: ['a'] });
    await session.close();
    expect(totals()).toMatchObject([{ purpose: 'example.cli', calls: 1, successes: 1, input_tokens: 500 }]);
  });

  it('长音频切成三段分别转写，各记一次；第二段被拒绝时停止并保留前面的账', async () => {
    const fixtures = new URL('../../../../../features/transcription/__tests__/fixtures/', import.meta.url);
    const worker = fileURLToPath(new URL('audioProcessing.worker.cjs', fixtures));
    // macOS 首次加载原生 Opus 可能超过用例时限，先在测试进程加载。
    await import('@discordjs/opus');
    await queueManager.initialize({ workerRuntime: {
      audioProcessingScriptPath: worker, semanticSchemaScriptPath: worker, pluginBootstrapScriptPath: worker,
    } });
    try {
      const service = new LongAudioTranscriptionService(createMeteredTranscriptionPort(database.getDb()));
      const tone = await readFile(new URL('tone.webm', fixtures));
      const options = {
        modelId: 'speech', tempDir: directory,
        segmentationParams: { segmentThresholdS: 0.04, maxSegmentThresholdS: 0.05, overlapS: 0 },
      };
      const result = await service.transcribeFromBuffer(tone, 'meeting.webm', options);
      expect(result.processStats?.segmentCount).toBe(3);
      expect(totals()).toMatchObject([{
        purpose: 'long_audio_transcription', model_id: 'speech', calls: 3, successes: 3, unpriced_calls: 3,
      }]);
      provider.mockResolvedValueOnce(Response.json({ text: '第一段' })).mockResolvedValueOnce(new Response('', { status: 500 }));
      await expect(service.transcribeFromBuffer(tone, 'meeting.webm', options)).rejects.toThrow('转录片段 2 失败');
      expect(totals()).toMatchObject([{ calls: 5, successes: 4, failures: 1 }]);
    } finally {
      await queueManager.shutdown();
    }
  });
});
