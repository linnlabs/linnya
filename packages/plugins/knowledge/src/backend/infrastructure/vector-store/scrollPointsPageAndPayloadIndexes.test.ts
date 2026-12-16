import { describe, expect, it, vi } from 'vitest';
import type { QdrantClient } from '@qdrant/js-client-rest';
import type { PluginLoggerPort } from '@plugin/backend/loggingRuntime';
import { scrollPointsPageImpl } from './scroll/scrollPointsPage';
import {
  ensurePayloadIndexesImpl,
  resolveCollectionPayloadIndexes,
} from './collections/ensurePayloadIndexes';

function createSilentLogger(): PluginLoggerPort {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

describe('scrollPointsPageImpl & ensurePayloadIndexesImpl', () => {
  it('passes narrow withPayload field list when provided and defaults to true', async () => {
    const scroll = vi.fn<QdrantClient['scroll']>().mockResolvedValue({
      points: [{ id: 'p-1', payload: { doc_id: 'doc-1' } }],
      next_page_offset: null,
    });
    const client: Pick<QdrantClient, 'scroll'> = { scroll };
    const logger = createSilentLogger();

    const narrow = await scrollPointsPageImpl(client, 'kb-1', 100, undefined, logger, {
      withPayload: ['doc_id'],
    });
    expect(narrow.points).toEqual([{ id: 'p-1', payload: { doc_id: 'doc-1' } }]);
    expect(scroll).toHaveBeenNthCalledWith(1, 'kb-1', {
      limit: 100,
      with_payload: ['doc_id'],
      with_vector: false,
    });

    await scrollPointsPageImpl(client, 'kb-1', 10, undefined, logger);
    expect(scroll).toHaveBeenNthCalledWith(2, 'kb-1', {
      limit: 10,
      with_payload: true,
      with_vector: false,
    });
  });

  it('resolves expected payload indexes per collection kind and tolerates partial index failures', async () => {
    expect(resolveCollectionPayloadIndexes('kb-abc').map(i => i.fieldName)).toEqual([
      'doc_id',
      'block_type',
      'page_number',
    ]);
    expect(resolveCollectionPayloadIndexes('kg_edges_kb1').map(i => i.fieldName)).toEqual([
      'metadata.edge_id',
      'metadata.doc_id',
    ]);
    expect(resolveCollectionPayloadIndexes('kg_nodes_kb1').map(i => i.fieldName)).toEqual([
      'metadata.node_id',
      'metadata.doc_id',
    ]);

    const createPayloadIndex = vi
      .fn<QdrantClient['createPayloadIndex']>()
      .mockRejectedValueOnce(new Error('already exists'))
      .mockResolvedValue({ operation_id: 2, status: 'acknowledged' });
    const client: Pick<QdrantClient, 'createPayloadIndex'> = { createPayloadIndex };
    const logger = createSilentLogger();

    await expect(
      ensurePayloadIndexesImpl(
        client,
        'kb-abc',
        resolveCollectionPayloadIndexes('kb-abc'),
        logger
      )
    ).resolves.toBeUndefined();
    expect(createPayloadIndex).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
