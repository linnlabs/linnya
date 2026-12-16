import { createKnowledgeIndexFixture } from '../../index-rebuild/testkit/createKnowledgeIndexFixture';
import { describe, expect, it, vi } from 'vitest';

import type { MetadataRepository } from '../metadataRepository';
import type { QdrantRepository } from '../qdrantRepository';
import { QdrantAdapter } from '../vector-store/QdrantAdapter';
import { QdrantRepositoryImpl } from '../QdrantRepositoryImpl';
import {
  runChunkCollectionStartupMaintenanceOnce,
  type ChunkCollectionMaintenanceCapableRepository,
} from './startupChunkCollectionMaintenance';

function createMetadataRepositoryStub(): MetadataRepository {
  return {
    indexState: createKnowledgeIndexFixture(['default', 'kb-2'], { modelId: 'model', spaceId: 'space' }),
    createKnowledgeBase: async (kb) => kb,
    getAllKnowledgeBases: async () => [
      {
        id: 'default',
        name: '默认',
        description: '',
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        enableGraphIndexing: false,
        tags: [],
      },
      {
        id: 'kb-2',
        name: '知识库2',
        description: '',
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        enableGraphIndexing: false,
        tags: [],
      },
    ],
    getDocumentCountsByKnowledgeBaseIds: async () => ({}),
    getKnowledgeBaseById: async () => undefined,
    getKnowledgeBaseEmbeddingProvenance: async () => null,
    setKnowledgeBaseEmbeddingProvenance: async () => undefined,
    deleteKnowledgeBase: async () => true,
    updateKnowledgeBase: async () => undefined,
    addDocument: async (doc) => doc,
    getDocumentById: async () => undefined,
    getDocumentsInKnowledgeBase: async () => [],
    getAllDocuments: async () => [],
    updateDocumentStatus: async () => true,
    updateDocumentParseDiagnostics: async () => true,
    deleteDocument: async () => true,
    close: () => undefined,
  };
}

function createQdrantRepositoryStub(): QdrantRepository {
  return {
    getOrCreateCollection: async () => undefined,
    deleteCollection: async () => undefined,
    addPoints: async () => undefined,
    semanticSearch: async () => [],
    keywordSearch: async () => [],
    hybridSearch: async () => ({
      semanticResults: [],
      keywordResults: [],
      combinedResults: [],
    }),
    deletePointsByDocId: async () => undefined,
    deletePointsByIds: async () => undefined,
    deletePointsByFilter: async () => undefined,
    countPointsByDocId: async () => 0,
    countPointsByIds: async () => 0,
    getCollectionInfo: async () => ({
      vectors_count: 0,
      indexed_vectors_count: 0,
      points_count: 0,
      segments_count: 0,
      config: {},
    }),
    getAllPoints: async () => [],
    scrollPointsPage: async () => ({ points: [], nextOffset: undefined }),
    collectionExists: async () => false,
  };
}

describe('startupChunkCollectionMaintenance', () => {
  it('仓储不支持空集合清理时应直接跳过', async () => {
    const stats = await runChunkCollectionStartupMaintenanceOnce(
      createMetadataRepositoryStub(),
      createQdrantRepositoryStub()
    );

    expect(stats).toEqual({
      scannedCollections: 0,
      deletedEmptyCollections: 0,
      skippedCollections: 0,
      failedCollections: 0,
    });
  });

  it('概要为零时以精确点数为准，仅回收确实为空的集合', async () => {
    const adapter = new QdrantAdapter({ url: 'http://localhost:6333' });
    vi.spyOn(adapter, 'collectionExists').mockResolvedValue(true);
    vi.spyOn(adapter, 'getCollection').mockResolvedValue({ points_count: 0 });
    vi.spyOn(adapter, 'countPoints').mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const remove = vi.spyOn(adapter, 'deleteCollection').mockResolvedValue(undefined);
    const repository = new QdrantRepositoryImpl(async () => adapter);
    const result = await runChunkCollectionStartupMaintenanceOnce(createMetadataRepositoryStub(), repository);
    expect(remove.mock.calls).toEqual([['kb-2']]);
    expect(result).toMatchObject({ skippedCollections: 1, deletedEmptyCollections: 1 });
  });

  it('应遍历所有知识库并累计统计', async () => {
    const deleteChunkCollectionIfEmpty = vi
      .fn<(collectionName: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const repository: ChunkCollectionMaintenanceCapableRepository = {
      ...createQdrantRepositoryStub(),
      deleteChunkCollectionIfEmpty,
    };

    const stats = await runChunkCollectionStartupMaintenanceOnce(
      createMetadataRepositoryStub(),
      repository
    );

    expect(deleteChunkCollectionIfEmpty).toHaveBeenCalledTimes(2);
    expect(stats).toEqual({
      scannedCollections: 2,
      deletedEmptyCollections: 1,
      skippedCollections: 1,
      failedCollections: 0,
    });
  });
});
