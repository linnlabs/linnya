import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { TextGenerationFailure } from 'src/domains/model-inference';
import type { PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { WorkerThreadQueue } from 'src/infra/task-queue/WorkerThreadQueue';
import { pluginWorkerSdkAliases } from '../../../scripts/build/plugin-worker-sdk.mjs';
import { createInferenceWorkerRequestHandler } from '../../app-hosts/linnya/adapters/inference/worker-requests/createInferenceWorkerRequestHandler';

function stubModule(name: string, source: string): Plugin {
  return {
    name: `stub-${name}`,
    setup(buildApi) {
      buildApi.onResolve({ filter: new RegExp(`^${name}$`) }, () => ({
        path: name,
        namespace: `stub-${name}`,
      }));
      buildApi.onLoad({ filter: /.*/, namespace: `stub-${name}` }, () => ({
        contents: source,
        loader: 'js',
      }));
    },
  };
}

function ports(generate: PluginInferencePort['textGeneration']['generate']): PluginInferencePort {
  return {
    embedding: {
      embed: vi.fn(async () => ({ vectors: [], spaceId: 'unused' })),
    },
    textGeneration: { generate },
    reranking: {
      rerank: vi.fn(async () => ({ ranking: [] })),
    },
    documentOcr: {
      resolveModelProfile: vi.fn(async () => undefined),
      recognizeDocument: vi.fn(async () => ({ pages: [], totalPages: 0 })),
    },
  };
}

describe('图片解析经 Worker 推理桥传递失败', () => {
  it('Worker 重建的不可重试错误只请求一次', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-image-worker-retry-'));
    const workerScript = path.join(root, 'worker.mjs');
    const imagePath = path.join(root, 'input.png');
    const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#f00' } })
      .png()
      .toBuffer();
    await writeFile(imagePath, png);
    await build({
      entryPoints: [
        fileURLToPath(
          new URL('./testkit/imageRetry.worker.fixture.ts', import.meta.url)
        ),
      ],
      outfile: workerScript,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      logLevel: 'silent',
      tsconfig: path.resolve('tsconfig.json'),
      alias: pluginWorkerSdkAliases(process.cwd()),
      plugins: [
        stubModule('sharp', 'export default function sharp() { return { metadata: async () => ({ pages: 1 }) }; }'),
        stubModule('@napi-rs/canvas', 'export async function loadImage() { throw new Error("unused"); }'),
      ],
    });

    const authError = new TextGenerationFailure(
      'provider',
      'provider_http_401',
      false,
      'unauthorized'
    );
    const generate = vi
      .fn<PluginInferencePort['textGeneration']['generate']>()
      .mockRejectedValueOnce(authError)
      .mockResolvedValue({ text: '不应发生的第二次请求', reasoning: '', finishReason: 'stop' });
    const inference = ports(generate);
    const queue = new WorkerThreadQueue<{ inputPath: string }>({
      workerScript,
      maxConcurrency: 1,
      hostRequestHandler: () =>
        createInferenceWorkerRequestHandler(inference, {
          allowedOperations: new Set(['text']),
          modelIds: new Set(['vision-model']),
          inputFiles: [],
        }),
    });
    try {
      const failure = new Promise<string>((resolve, reject) => {
        queue.once('taskCompleted', () => reject(new Error('worker unexpectedly completed')));
        queue.once('taskFailed', ({ error }: { error: string }) => resolve(error));
      });
      await queue.addJob('image-auth', { inputPath: imagePath });
      await expect(failure).resolves.toContain('unauthorized');
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      await queue.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });
});
