import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QdrantClient } from '@qdrant/js-client-rest';
import { expect, it, vi } from 'vitest';
import { initialKnowledgeSchema } from '../../../packages/plugins/knowledge/src/backend/database/migrations/initialKnowledgeSchema';
import { createKnowledgeBase } from '../../../packages/plugins/knowledge/src/backend/domain/knowledgeBase';
import { FileOriginalDocumentRepository } from '../../../packages/plugins/knowledge/src/backend/infrastructure/fileOriginalDocumentRepository';
import { QdrantRepositoryImpl } from '../../../packages/plugins/knowledge/src/backend/infrastructure/QdrantRepositoryImpl';
import { runChunkCollectionStartupMaintenanceOnce } from '../../../packages/plugins/knowledge/src/backend/infrastructure/qdrant-repository/startupChunkCollectionMaintenance';
import { BetterSqliteMetadataRepository } from '../../../packages/plugins/knowledge/src/backend/infrastructure/sqlite/better-sqlite-metadata.repository';
import { QdrantAdapter } from '../../../packages/plugins/knowledge/src/backend/infrastructure/vector-store/QdrantAdapter';
import { DatabaseService } from '../../../src/electron-main/services/database';
import { withBundledQdrant } from './withBundledQdrant';

const binary = process.env.LINNYA_TEST_QDRANT_BINARY;
const config = 'service:\n  host: 127.0.0.1\n  http_port: 0\n  grpc_port: null\n';
const collection = 'library';

it.runIf(binary)('后台维护遇到回灌中断后，重启仍可检索全部已有向量和原件', async () => {
  if (!binary) throw new Error('需要随包 Qdrant 路径');
  const root = await mkdtemp(join(tmpdir(), 'linnya-chunk-maintenance-'));
  const database = new DatabaseService(join(root, 'workspace.sqlite'));
  const points = Array.from({ length: 201 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    vector: { default: i === 200 ? [0, 1] : [1, 0], bm25: { indices: [i], values: [1] } },
    payload: { doc_id: 'doc', block_id: `block-${i}`, document: `段落 ${i}`, doc_title: '资料', block_type: 'text' },
  }));
  const pdf = Buffer.from('%PDF-1.4\n% local fixture\n%%EOF');
  try {
    database.initialize();
    initialKnowledgeSchema.up(database.getDb());
    const metadata = new BetterSqliteMetadataRepository(database.getDb());
    await metadata.createKnowledgeBase(createKnowledgeBase(collection, '资料库'));
    metadata.indexState.publishRebuilt(collection, { modelId: 'model', spaceId: 'space' });
    const originals = new FileOriginalDocumentRepository(join(root, 'originals'));
    const sourcePath = join(root, 'sample.pdf');
    await writeFile(sourcePath, pdf);
    const original = await originals.save({ kbId: collection, docId: 'doc', sourcePath, originalFilename: '资料.pdf' });
    await withBundledQdrant(binary, root, config, async url => {
      const client = new QdrantClient({ url, checkCompatibility: false });
      await client.createCollection(collection, { vectors: { default: { size: 2, distance: 'Cosine' } }, sparse_vectors: { bm25: {} }, optimizers_config: { default_segment_number: 4 } });
      await client.upsert(collection, { wait: true, points });
      const adapter = new QdrantAdapter({ url });
      const write = adapter.upsertPoints.bind(adapter);
      let batches = 0;
      vi.spyOn(adapter, 'upsertPoints').mockImplementation((name, batch) => {
        if (++batches === 2) throw new Error('模拟第二批回灌中断');
        return write(name, batch);
      });
      await runChunkCollectionStartupMaintenanceOnce(metadata, new QdrantRepositoryImpl(async () => adapter));
    });
    // 同一存储目录、全新 Qdrant 进程。末点是独有的向量与关键词命中，仅查总数不足以证明可检索。
    await withBundledQdrant(binary, root, config, async url => {
      const client = new QdrantClient({ url, checkCompatibility: false });
      expect((await client.count(collection, { exact: true })).count).toBe(201);
      const adapter = new QdrantAdapter({ url });
      await runChunkCollectionStartupMaintenanceOnce(metadata, new QdrantRepositoryImpl(async () => adapter));
      const page = await client.scroll(collection, { limit: 202, with_payload: true, with_vector: true });
      expect(page.points).toEqual(points);
      const dense = await client.search(collection, { vector: { name: 'default', vector: [0, 1] }, limit: 1 });
      const sparse = await client.search(collection, { vector: { name: 'bm25', vector: { indices: [200], values: [1] } }, limit: 1 });
      expect([dense[0]?.id, sparse[0]?.id]).toEqual([points[200].id, points[200].id]);
      expect(await readFile(original.path)).toEqual(pdf);
    });
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
