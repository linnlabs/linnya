import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { buildModelImageGenerationRoute } from '@app/schemas/model-inference';
import { submitPluginGeneration } from '@plugin/backend/pluginGeneration';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { ensureManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import type { ModelConfig } from 'src/domains/model-catalog';
import { PROJECT_SCHEMAS, createProjectLifecycle } from 'src/domains/projects';
import { createMeteredImageGenerationPort } from '../../../adapters/image-generation';
import { getRunCostSchemaProviders } from '../../../adapters/token-accounting/schema-providers';
import { createPluginGenerationExecution } from '../orchestration/executePluginGeneration';
import { createGenerationInteraction } from '../orchestration/generationInteraction';

it('同一宽高比请求用尺寸模型确认时保留拒绝原因，用宽高比模型确认后才生成并写回资产', async () => {
  const root = await mkdtemp(join(tmpdir(), 'generation-shape-'));
  const db = new Database(':memory:');
  try {
    db.exec([...PROJECT_SCHEMAS, ...ASSET_LEDGER_SCHEMAS,
      ...getRunCostSchemaProviders().flatMap(provider => provider.getSchema())].join(';'));
    ensureManagedImageStoreBinding({ db });
    const projectId = createProjectLifecycle(db).create({ name: 'Studio' });
    const bytes = await sharp({ create: { width: 16, height: 9, channels: 3, background: 'white' } }).png().toBuffer();
    const invoke = vi.fn(async () => ({ model: 'ratio', images: [{ bytes }] }));
    const image = createMeteredImageGenerationPort(db, {
      catalog: {
        async initialize() {},
        getModel(id): ModelConfig {
          return {
            id, model_name: id, display_name: id, description: '', catalog_source: 'default',
            capabilities: ['image_generation'], ui_visibility: ['image_generation'],
            credential_reference: { kind: 'environment_variable', environment_variable: 'FIXTURE_IMAGE_KEY' },
            image_generation_route: buildModelImageGenerationRoute({
              profile_id: id === 'pixels' ? 'openai_image_generation' : 'xai_image_generation', endpoint_id: 'sample',
              endpoint_model_id: id, base_url: 'https://example.invalid',
            }),
            image_generation: id === 'pixels' ? { allowed_sizes: ['1024x1024'] } : { allowed_aspect_ratios: ['16:9'] },
          };
        },
      },
      credentialResolver: { resolve: async () => ({ profile: 'bearer', secret: 'fixture' }) },
      invoke,
    });
    const execute = createPluginGenerationExecution({ db: () => db, appDataRoot: () => root,
      image: () => image, text: () => { throw new Error('只执行图片请求'); }, supportsReferences: async () => false });
    const host = createGenerationInteraction(execute, () => 'Studio', () => true);
    const writeback = vi.fn();
    const shape = { kind: 'aspect_ratio', aspectRatio: '16:9' } as const;
    async function generate(modelId: string) {
      const origin = { event: {}, signal: new AbortController().signal, pluginId: 'fixture', pluginName: 'Fixture', sessionId: 'window' };
      const prompt = await host.begin(origin, async () => {
        const result = await submitPluginGeneration(origin.event, { kind: 'image', projectId, maxConcurrency: 1,
          items: [{ id: 'cover', prompt: 'cover', count: 1, shape }] }, writeback);
        if (result.status !== 'started') throw new Error(result.status);
        await result.batch.settled();
        return result.batch.progress().items;
      });
      if (prompt.stage !== 'confirm') throw new Error('应先确认请求');
      return host.decide(origin.sessionId, { id: prompt.id, answer: { modelId } });
    }
    expect(await generate('pixels')).toEqual({ stage: 'result', value: [{ id: 'cover', state: 'failed', reason: 'image_shape_mismatch' }] });
    expect(invoke).not.toHaveBeenCalled();
    expect(writeback).not.toHaveBeenCalled();
    expect(db.prepare('SELECT * FROM one_shot_usage').all()).toEqual([]);
    expect(await generate('ratio')).toEqual({ stage: 'result', value: [{ id: 'cover', state: 'completed' }] });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT * FROM one_shot_usage').all()).toMatchObject([
      { purpose: 'plugin_image_generation', model_id: 'ratio', calls: 1, successes: 1, unpriced_calls: 1 },
    ]);
    expect(invoke).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ shape }));
    const asset = db.prepare<[string], { id: string }>('SELECT asset_id AS id FROM project_asset_links WHERE project_id=?').get(projectId);
    expect(asset).toBeDefined();
    expect(writeback.mock.calls).toEqual([['cover', { kind: 'image', modelId: 'ratio', assetIds: [asset?.id] }]]);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
