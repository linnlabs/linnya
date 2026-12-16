import type { QdrantClient } from '@qdrant/js-client-rest';
import type { PluginLoggerPort } from '@plugin/backend/loggingRuntime';

export interface PayloadIndexDefinition {
  readonly fieldName: string;
  readonly fieldSchema: 'keyword' | 'integer';
}

export const CHUNK_COLLECTION_PAYLOAD_INDEXES: readonly PayloadIndexDefinition[] = [
  { fieldName: 'doc_id', fieldSchema: 'keyword' },
  { fieldName: 'block_type', fieldSchema: 'keyword' },
  { fieldName: 'page_number', fieldSchema: 'integer' },
];

export const GRAPH_EDGE_COLLECTION_PAYLOAD_INDEXES: readonly PayloadIndexDefinition[] = [
  { fieldName: 'metadata.edge_id', fieldSchema: 'keyword' },
  { fieldName: 'metadata.doc_id', fieldSchema: 'keyword' },
];

export const GRAPH_NODE_COLLECTION_PAYLOAD_INDEXES: readonly PayloadIndexDefinition[] = [
  { fieldName: 'metadata.node_id', fieldSchema: 'keyword' },
  { fieldName: 'metadata.doc_id', fieldSchema: 'keyword' },
];

export function resolveCollectionPayloadIndexes(
  collectionName: string
): readonly PayloadIndexDefinition[] {
  if (collectionName.startsWith('kg_edges_')) {
    return GRAPH_EDGE_COLLECTION_PAYLOAD_INDEXES;
  }
  if (collectionName.startsWith('kg_nodes_')) {
    return GRAPH_NODE_COLLECTION_PAYLOAD_INDEXES;
  }
  return CHUNK_COLLECTION_PAYLOAD_INDEXES;
}

/**
 * 为高频过滤字段创建 Qdrant payload 索引，避免按 doc_id / block_type / page_number / edge_id 过滤或删除时全段扫描。
 * 索引缺失不影响正确性，单个索引失败仅记录警告，不阻断集合创建。
 */
export async function ensurePayloadIndexesImpl(
  client: Pick<QdrantClient, 'createPayloadIndex'>,
  collectionName: string,
  indexes: readonly PayloadIndexDefinition[],
  logger: PluginLoggerPort
): Promise<void> {
  for (const index of indexes) {
    try {
      await client.createPayloadIndex(collectionName, {
        field_name: index.fieldName,
        field_schema: index.fieldSchema,
        wait: false,
      });
    } catch (error) {
      logger.warn(
        `[QdrantAdapter] Failed to create payload index ${index.fieldName} (${index.fieldSchema}) on ${collectionName}: ${String(error)}`
      );
    }
  }
}
