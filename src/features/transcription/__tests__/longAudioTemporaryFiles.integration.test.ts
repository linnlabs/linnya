import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { queueManager } from '../../../infra/task-queue/queues';
import type { TranscriptionPort } from '../definitions/transcriptionPort';
import { LongAudioTranscriptionService } from '../longAudioTranscriptionService';

// 0.12 秒的合成 440 Hz WebM/Opus，无需麦克风、网络或外部编码工具。
const tone = await readFile(new URL('./fixtures/tone.webm', import.meta.url));
const workerScript = fileURLToPath(new URL('./fixtures/audioProcessing.worker.cjs', import.meta.url));

describe('长录音转写请求的文件归属', () => {
  let root: string;
  let original: string;

  beforeAll(async () => {
    // 队列初始化只绑定脚本，prism-media 到首次创建解码器时才加载原生 Opus。
    // macOS 干净检出时首载曾超过 5 秒。先在测试进程加载同一份库，避免用例超时清理
    // 正在加载原生模块的 Worker。每次转写仍独立启动 Worker，每个用例结束后单独回收。
    await import('@discordjs/opus');
  });

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'linnya-transcription-files-'));
    original = path.join(root, 'recording.webm');
    await writeFile(original, tone);
    await queueManager.initialize({ workerRuntime: {
      audioProcessingScriptPath: workerScript,
      semanticSchemaScriptPath: workerScript,
      pluginBootstrapScriptPath: workerScript,
    } });
  });

  afterEach(async () => {
    await queueManager.shutdown();
    await rm(root, { recursive: true, force: true });
  });

  it('转写完成后调用方目录中的原始录音仍可读回', async () => {
    const service = new LongAudioTranscriptionService({
      transcribe: async () => ({ modelId: 'test', text: '录音' }),
    });
    await service.transcribe(original, { tempDir: root });
    await expect(readFile(original)).resolves.toEqual(tone);
    expect(await readdir(root)).toEqual(['recording.webm']);
  });

  it('同一父目录下并发转写路径与上传，各自清理，显式保留的只有 WAV', async () => {
    const transcribe = vi.fn<TranscriptionPort['transcribe']>(async (_modelId, audio, filename) => {
      const wav = await readFile(filename);
      expect(wav).toEqual(Buffer.from(audio));
      expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
      expect(wav.readUInt32LE(24)).toBe(16000);
      expect(wav.length).toBeGreaterThan(44);
      return { modelId: 'test', text: '一段录音' };
    });
    const service = new LongAudioTranscriptionService({ transcribe });
    const existing = path.join(root, 'segment_0000.wav');
    await writeFile(existing, '已有文件');
    const results = await Promise.all([
      service.transcribe(original, { tempDir: root, modelId: 'default' }),
      service.transcribeFromBuffer(tone, 'recording.webm', { tempDir: root, modelId: 'debug', keepTempFiles: true }),
    ]);
    expect(results.map(result => result.text)).toEqual(['一段录音', '一段录音']);
    const paths = transcribe.mock.calls.map(([, , filename]) => filename);
    expect(paths).toHaveLength(2);
    expect(new Set(paths).size).toBe(2);
    const files = await readdir(root, { recursive: true, withFileTypes: true });
    const remaining = files.filter(file => file.isFile()).map(file => path.join(file.parentPath, file.name));
    const retained = transcribe.mock.calls.filter(([modelId]) => modelId === 'debug').map(([, , filename]) => filename);
    expect(retained).toHaveLength(1);
    expect(remaining.sort()).toEqual([original, existing, ...retained].sort());
    expect(await readdir(root)).toHaveLength(3);
    expect(await readFile(original)).toEqual(tone);
    expect(await readFile(existing, 'utf8')).toBe('已有文件');
  });

  it('上传解码失败或识别端拒绝已写出的 WAV，均清理请求并保留原始录音', async () => {
    const transcribe = vi.fn<TranscriptionPort['transcribe']>(async (_modelId, _audio, filename) => {
      expect((await readFile(filename)).toString('ascii', 0, 4)).toBe('RIFF');
      throw new Error('识别不可用');
    });
    const service = new LongAudioTranscriptionService({ transcribe });
    const damaged = Buffer.from(tone);
    damaged.write('BadCodec', damaged.indexOf('OpusHead'), 'ascii');
    await expect(service.transcribeFromBuffer(damaged, 'bad.webm', { tempDir: root }))
      .rejects.toThrow('Audio codec is not Opus');
    expect(transcribe).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual(['recording.webm']);
    await expect(service.transcribeFromBuffer(tone, 'tone.webm', { tempDir: root }))
      .rejects.toThrow('识别不可用');
    expect(transcribe).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual(['recording.webm']);
    expect(await readFile(original)).toEqual(tone);
  });
});
