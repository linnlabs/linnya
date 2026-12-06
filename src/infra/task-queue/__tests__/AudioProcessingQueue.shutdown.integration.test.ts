import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

  it('等待活动 Worker 真实退出，且并发关闭共享同一 settlement', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-audio-worker-owner-'));
    temporaryDirectories.push(root);
    const markerPath = path.join(root, 'worker.log');
    const queue = new AudioProcessingQueue();
    await queue.initialize(shutdownWorkerPath);

    const cancellation = vi.fn();
    const request = { filePath: markerPath, outputDir: root, config: DEFAULT_CONFIG };
    queue.processAudio(request).on('error', cancellation);
    await vi.waitFor(async () => {
      expect(await readFile(markerPath, 'utf8')).toContain('started');
    });

    const firstShutdown = queue.shutdown();
    const secondShutdown = queue.shutdown();
    expect(secondShutdown).toBe(firstShutdown);
    await firstShutdown;

    const contentAfterShutdown = await readFile(markerPath, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(await readFile(markerPath, 'utf8')).toBe(contentAfterShutdown);
    expect(cancellation).toHaveBeenCalledWith(expect.objectContaining({
      message: '音频处理任务因队列关闭而取消',
    }));
    expect(() => queue.processAudio(request)).toThrow('未初始化');
  });
});
