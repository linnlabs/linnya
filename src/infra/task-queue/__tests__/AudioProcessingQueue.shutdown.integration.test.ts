import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setEnvironmentData } from 'node:worker_threads';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CONFIG } from '../../../features/transcription/audio-preprocessing/config';
import { AudioProcessingQueue } from '../AudioProcessingQueue';

const temporaryDirectories: string[] = [];
const shutdownWorkerPath = fileURLToPath(new URL(
  './fixtures/audioProcessingShutdown.worker.cjs',
  import.meta.url,
));

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, {
    recursive: true,
    force: true,
  })));
});

describe('AudioProcessingQueue', () => {
  it('长音频 Worker 可以完成任务，解码日志只写入宿主 stderr', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-audio-worker-log-'));
    temporaryDirectories.push(root);
    const script = path.join(root, 'decoder.cjs');
    await writeFile(script, `
      const { parentPort } = require('node:worker_threads');
      parentPort.once('message', () => {
        console.log('audio-decoder-stdout');
        console.error('audio-decoder-stderr');
        parentPort.postMessage({type: 'done', totalSegments: 1, totalDuration: 185,
          stats: {segmentCount: 1, avgSegmentDuration: 185}});
      });
    `);
    const stdout = vi.spyOn(process.stdout, 'write');
    const stderr = vi.spyOn(process.stderr, 'write');
    const queue = new AudioProcessingQueue();
    await queue.initialize(script);
    try {
      const task = queue.processAudio({ filePath: 'recording.webm', outputDir: root, config: DEFAULT_CONFIG });
      const [result] = await once(task, 'done');
      expect(result).toMatchObject({ totalSegments: 1, totalDuration: 185 });
      await vi.waitFor(() => expect(queue.hasActiveTasks()).toBe(false));
      const diagnostics = stderr.mock.calls.map(([chunk]) => String(chunk)).join('');
      expect(diagnostics).toContain('audio-decoder-stdout');
      expect(diagnostics).toContain('audio-decoder-stderr');
      expect(stdout.mock.calls.map(([chunk]) => String(chunk)).join('')).not.toContain('audio-decoder-');
    } finally {
      await queue.shutdown();
    }
  });

  // macOS 干净检出时 Opus 首载曾超过 5 秒，这里必须等真实加载结束才能验证安全退出。
  it('首次加载 Opus 时并发关闭等待线程退出，重新初始化后仍能解码', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-audio-worker-owner-'));
    temporaryDirectories.push(root);
    const queue = new AudioProcessingQueue();
    const fixtures = new URL('../../../features/transcription/__tests__/fixtures/', import.meta.url);
    const filePath = fileURLToPath(new URL('tone.webm', fixtures));
    const request = { filePath, outputDir: root, config: DEFAULT_CONFIG };
    const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const cancellation = vi.fn();
    setEnvironmentData(root, gate);
    try {
      await queue.initialize(shutdownWorkerPath);
      const task = queue.processAudio(request).on('error', cancellation);
      const [progress] = await once(task, 'progress');
      expect(progress).toMatchObject({ stage: 'loading' });

      const shutdown = queue.shutdown();
      expect(queue.shutdown()).toBe(shutdown);
      expect(queue.hasActiveTasks()).toBe(true);
      expect(cancellation).not.toHaveBeenCalled();
    } finally {
      setEnvironmentData(root, undefined);
      Atomics.store(gate, 0, 1);
      Atomics.notify(gate, 0);
      await queue.shutdown();
    }

    expect(await readFile(path.join(root, 'worker.log'), 'utf8')).toBe('cancelled');
    expect((await readdir(root, { recursive: true })).some(name => name.endsWith('.wav'))).toBe(false);
    expect(cancellation).toHaveBeenCalledOnce();
    expect(cancellation).toHaveBeenCalledWith(expect.objectContaining({
      message: '音频处理任务因队列关闭而取消',
    }));
    expect(queue.hasActiveTasks()).toBe(false);
    expect(() => queue.processAudio(request)).toThrow('未初始化');

    try {
      await queue.initialize(fileURLToPath(new URL('audioProcessing.worker.cjs', fixtures)));
      const [result] = await once(queue.processAudio(request), 'done');
      expect(result).toMatchObject({ totalSegments: 1 });
    } finally {
      await queue.shutdown();
    }
  }, 15_000);
});
