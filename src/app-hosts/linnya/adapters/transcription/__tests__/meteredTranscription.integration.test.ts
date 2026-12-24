import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSCRIPTION_CAPABILITY_IDS, type TranscriptionRoute } from '@app/schemas/transcription';
import type { ModelConfig } from 'src/domains/model-catalog';
import {
  LongAudioTranscriptionService,
  TranscriptionModelUnavailableError,
} from 'src/features/transcription';
import { queueManager } from 'src/infra/task-queue/queues';
import { Logger } from 'src/shared/logger';
import { getRunCostSchemaProviders } from '../../token-accounting/schema-providers';
import { createMeteredTranscriptionPort } from '../index';

// 只替换供应商网络和模型目录，端口、官方 SDK、长音频服务和用量表都是正式实现。
const provider = vi.fn<typeof fetch>();
const purpose = 'example.transcription';
const audio = new Uint8Array(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'ascii'));
let db: Database.Database;

function speechModel(id: string, surface: TranscriptionRoute['api_surface']): ModelConfig {
  const route = { endpoint_id: 'fixture', endpoint_model_id: id, auth_profile: 'bearer' } as const;
  return {
    id,
    model_name: id,
    display_name: id,
    description: '',
    catalog_source: 'user',
    ui_visibility: [],
    capabilities: ['audio_transcription'],
    transcription_route:
      surface === 'openai_audio_transcriptions'
        ? {
            ...route,
            api_surface: surface,
            capability_id: TRANSCRIPTION_CAPABILITY_IDS.OPENAI,
            base_url: 'https://speech.invalid/v1',
          }
        : {
            ...route,
            api_surface: surface,
            capability_id: TRANSCRIPTION_CAPABILITY_IDS.ALIBABA,
            base_url: 'https://speech.invalid/compatible-mode/v1',
          },
  };
}

function createPort(models: readonly ModelConfig[]) {
  return createMeteredTranscriptionPort(db, {
    catalog: {
      initialize: async () => {},
      getModel: id => models.find(model => model.id === id),
      getModelsByCapability: capability =>
        models.filter(model => model.capabilities.includes(capability)),
      resolveCredential: () => 'fixture-secret',
    },
  });
}

/** OpenAI 带时间的返回格式。字段比我们用到的多，少一个官方 package 就会拒绝。 */
function timedReply(text: string, language: string, end: number) {
  return {
    text,
    language,
    duration: end,
    segments: [
      {
        id: 0,
        seek: 0,
        start: 0,
        end,
        text,
        tokens: [1],
        temperature: 0,
        avg_logprob: -0.1,
        compression_ratio: 1,
        no_speech_prob: 0,
      },
    ],
  };
}

beforeEach(() => {
  db = new Database(':memory:');
  for (const owner of getRunCostSchemaProviders()) for (const ddl of owner.getSchema()) db.exec(ddl);
  provider.mockReset();
  vi.stubGlobal('fetch', provider);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
});

describe('语音转写端口', () => {
  it.each([
    {
      model: 'whisper-1',
      format: 'verbose_json',
      reply: timedReply('你好，Linnya。', 'chinese', 2.5),
      output: {
        text: '你好，Linnya。',
        language: 'zh',
        duration: 2.5,
        segments: [{ start: 0, end: 2.5, text: '你好，Linnya。' }],
      },
    },
    {
      model: 'gpt-transcribe',
      format: null,
      reply: { text: '你好，Linnya。' },
      output: { text: '你好，Linnya。', segments: [] },
    },
  ])('OpenAI 接口：$model 按上游的模型表请求返回格式，不固定语言', async item => {
    provider.mockResolvedValue(Response.json(item.reply));
    const port = createPort([speechModel(item.model, 'openai_audio_transcriptions')]);
    expect(await port.transcribe({ purpose, modelId: item.model, audio })).toEqual({
      ...item.output,
      modelId: item.model,
    });
    const [url, init] = provider.mock.calls[0];
    expect(String(url)).toBe('https://speech.invalid/v1/audio/transcriptions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-secret');
    if (!(init?.body instanceof FormData)) throw new Error('expected multipart body');
    expect(init.body.get('model')).toBe(item.model);
    expect(init.body.get('response_format')).toBe(item.format);
    for (const field of ['language', 'prompt']) expect(init.body.has(field)).toBe(false);
  });

  it('没有指定模型时用目录里第一个转写模型，一个都没有时不发请求', async () => {
    provider.mockResolvedValue(
      Response.json({
        id: 'asr',
        created: 1_700_000_000,
        model: 'qwen3-asr-flash',
        choices: [
          { index: 0, message: { role: 'assistant', content: '你好。' }, finish_reason: 'stop' },
        ],
      })
    );
    const models = [
      speechModel('qwen3-asr-flash', 'dashscope_audio_chat_completions'),
      speechModel('whisper-1', 'openai_audio_transcriptions'),
    ];
    expect(await createPort(models).transcribe({ purpose, audio })).toEqual({
      text: '你好。',
      modelId: 'qwen3-asr-flash',
    });
    expect(String(provider.mock.calls[0][0])).toBe(
      'https://speech.invalid/compatible-mode/v1/chat/completions'
    );
    await expect(createPort([]).transcribe({ purpose, audio })).rejects.toThrow(
      TranscriptionModelUnavailableError
    );
    expect(provider).toHaveBeenCalledOnce();
  });

  it('长录音按服务返回的时间合并并带出语言；成功和报错都不把录音信息、文字或供应商原文写进日志', async () => {
    const fixtures = new URL('../../../../../features/transcription/__tests__/fixtures/', import.meta.url);
    const worker = fileURLToPath(new URL('audioProcessing.worker.cjs', fixtures));
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-metered-transcription-'));
    const original = path.join(root, 'recording.webm');
    // macOS 首次加载原生 Opus 可能超过用例时限，先在测试进程加载。
    await import('@discordjs/opus');
    await queueManager.initialize({
      workerRuntime: {
        audioProcessingScriptPath: worker,
        semanticSchemaScriptPath: worker,
        pluginBootstrapScriptPath: worker,
      },
    });
    const loggers = (['debug', 'info', 'warn', 'error'] as const).map(level =>
      vi.spyOn(Logger.prototype, level)
    );
    const stderr = vi.spyOn(process.stderr, 'write');
    // 三段内容不同，否则会被当作重叠或重复的句子去掉。
    const transcripts = ['Budget review starts.', 'Hiring plan delayed.', 'Launch moves to May.'];
    const vendorError = 'vendor-secret-error';
    try {
      await writeFile(original, await readFile(new URL('tone.webm', fixtures)));
      const service = new LongAudioTranscriptionService(
        createPort([speechModel('whisper-1', 'openai_audio_transcriptions')])
      );
      const options = {
        modelId: 'whisper-1',
        tempDir: root,
        segmentationParams: { segmentThresholdS: 0.04, maxSegmentThresholdS: 0.05, overlapS: 0 },
      };
      for (const text of transcripts) {
        provider.mockResolvedValueOnce(Response.json(timedReply(text, 'english', 0.04)));
      }
      const result = await service.transcribe(original, options);
      expect(result.metadata).toMatchObject({ language: 'en', model: 'whisper-1' });
      // 句子时间按所在片段平移后合成一段，结束时间落在整段录音的末尾。
      expect(result.segments).toMatchObject([
        { text: transcripts.join(' '), startTime: 0, endTime: expect.closeTo(0.12, 2) },
      ]);

      provider.mockImplementation(
        async () => new Response(vendorError, { status: 503, statusText: vendorError })
      );
      await expect(service.transcribe(original, options)).rejects.toThrow('provider_http_503');

      const logs = inspect(
        [loggers.map(spy => spy.mock.calls), stderr.mock.calls.map(call => String(call[0]))],
        { depth: null, maxStringLength: null }
      );
      expect(logs).toContain('TranscriptionFailure:provider_http_503');
      for (const secret of ['recording.webm', root, ...transcripts, vendorError, 'fixture-secret']) {
        expect(logs).not.toContain(secret);
      }
    } finally {
      stderr.mockRestore();
      await queueManager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });
});
