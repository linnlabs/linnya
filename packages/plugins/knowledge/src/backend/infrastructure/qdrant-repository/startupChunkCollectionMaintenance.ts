import type { KnowledgeActivityOwner } from '../../runtime/orchestration/createKnowledgeActivityOwner';
import { isObjectLike } from '@linnya/foundation';
/**
 * @file packages/plugins/knowledge/src/backend/infrastructure/qdrant-repository/startupChunkCollectionMaintenance.ts
 *
 * @brief 首次向量访问后清理空的正文集合
 */

import { Logger } from '@plugin/backend/loggingRuntime';

import type { MetadataRepository } from '../metadataRepository';
import type { QdrantRepository } from '../qdrantRepository';

export interface ChunkCollectionMaintenanceCapableRepository extends QdrantRepository {
  deleteChunkCollectionIfEmpty(collectionName: string): Promise<boolean>;
}

export function hasChunkCollectionMaintenanceCapability(
  repository: unknown
): repository is ChunkCollectionMaintenanceCapableRepository {
  if (!isObjectLike(repository)) {
    return false;
  }

  return typeof repository['deleteChunkCollectionIfEmpty'] === 'function';
}

export type ChunkCollectionStartupMaintenanceStats = {
  scannedCollections: number;
  deletedEmptyCollections: number;
  skippedCollections: number;
  failedCollections: number;
};

export async function runChunkCollectionStartupMaintenanceOnce(
  metadataRepository: MetadataRepository,
  qdrantRepository: QdrantRepository,
  activity?: KnowledgeActivityOwner
): Promise<ChunkCollectionStartupMaintenanceStats> {
  const logger = new Logger('ChunkCollectionStartupMaintenance');
  const stats: ChunkCollectionStartupMaintenanceStats = {
    scannedCollections: 0,
    deletedEmptyCollections: 0,
    skippedCollections: 0,
    failedCollections: 0,
  };

  if (!hasChunkCollectionMaintenanceCapability(qdrantRepository)) {
    logger.info('当前 QdrantRepository 未实现 chunk collection 空集合清理能力，跳过');
    return stats;
  }

  const knowledgeBases = await metadataRepository.getAllKnowledgeBases();
  const collectionNames = Array.from(
    new Set(
      knowledgeBases
        .map(kb => kb.id)
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map(id => id.trim())
    )
  );

  for (const collectionName of collectionNames) {
    stats.scannedCollections += 1;
    if (
      activity?.hasActivity(collectionName) ||
      !metadataRepository.indexState.read(collectionName).spaceId
    ) {
      stats.skippedCollections += 1;
      continue;
    }
    const lease = activity?.begin(collectionName, 'maintenance');
    try {
      if (await qdrantRepository.deleteChunkCollectionIfEmpty(collectionName)) {
        stats.deletedEmptyCollections += 1;
        logger.info(`已清理空的正文集合: ${collectionName}`);
      } else {
        stats.skippedCollections += 1;
      }
    } catch (error) {
      stats.failedCollections += 1;
      logger.error(
        `[ChunkCollectionStartupMaintenance] collection=${collectionName} 清理失败: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      lease?.release();
    }
  }

  return stats;
}
