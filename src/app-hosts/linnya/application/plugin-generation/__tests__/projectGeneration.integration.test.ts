import { expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { PROJECT_SCHEMAS, createProjectLifecycle } from 'src/domains/projects';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { ensureManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { ImageGenerationFailure, type ImageGenerationPort } from 'src/domains/image-generation';
import { createPluginGenerationExecution } from '../orchestration/executePluginGeneration';

it('用户的模型生成文本和项目资产，同项目可把资产作为参考图，其他项目被拒绝', async () => {
  const db = new Database(':memory:');
  const root = await mkdtemp(join(tmpdir(), 'project-images-'));
  try {
    db.exec([...PROJECT_SCHEMAS, 'CREATE TABLE workspace_nodes (id TEXT PRIMARY KEY, deleted_at INTEGER, project_id TEXT)', ...ASSET_LEDGER_SCHEMAS].join(';'));
    ensureManagedImageStoreBinding({ db });
    const projects = createProjectLifecycle(db);
    const project = projects.create({ name: 'Target' });
    const other = projects.create({ name: 'Other' });
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } }).png().toBuffer();
    const generate = vi.fn<ImageGenerationPort['generate']>(async args => ({ model: args.modelId, images: [{ bytes }] }));
    const text = vi.fn(async () => ({ text: 'draft', reasoning: '', finishReason: 'stop' as const }));
    const execute = createPluginGenerationExecution({ db: () => db, appDataRoot: () => root, image: () => ({ generate }),
      text: () => ({ generate: text }), supportsReferences: async () => true });
    const signal = new AbortController().signal;
    const item = { id: 'cover', prompt: 'cover', shape: { kind: 'size' as const, size: '2K' }, count: 1 };
    expect(await execute(project, { kind: 'text', item }, 'selected-text', signal)).toEqual({ output: { kind: 'text', text: 'draft', modelId: 'selected-text' } });
    expect(text).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'selected-text', signal }));
    const first = await execute(project, { kind: 'image', item }, 'selected-image', signal);
    if (!('output' in first) || first.output.kind !== 'image') throw new Error(JSON.stringify(first));
    expect(first.output.modelId).toBe('selected-image');
    const [id] = first.output.assetIds;
    expect(db.prepare('SELECT asset_id FROM project_asset_links WHERE project_id=?').all(project)).toEqual([{ asset_id: id }]);
    const withRef = { kind: 'image' as const, item: { ...item, referenceAssetIds: [id] } };
    expect(await execute(project, withRef, 'selected-image', signal)).toEqual(first);
    expect(generate.mock.calls[1][0].referenceImages?.[0]).toEqual(bytes);
    expect(await execute(other, withRef, 'selected-image', signal)).toEqual({ failure: 'invalid_response' });
    expect(generate).toHaveBeenCalledTimes(2);
    generate.mockRejectedValueOnce(new ImageGenerationFailure('protocol', 'model_not_found', false, 'model removed'));
    expect(await execute(other, { kind: 'image', item }, 'removed', signal)).toEqual({ failure: 'image_generation.model_not_configured' });
    generate.mockResolvedValueOnce({ model: 'selected-image', images: [{ bytes }, { bytes: Uint8Array.of(0) }] });
    expect(await execute(other, { kind: 'image', item: { ...item, count: 2 } }, 'selected-image', signal)).toEqual({ failure: 'invalid_response' });
    expect(db.prepare('SELECT asset_id FROM project_asset_links WHERE project_id=?').all(other)).toEqual([]);
  } finally { db.close(); await rm(root, { recursive: true, force: true }); }
});
