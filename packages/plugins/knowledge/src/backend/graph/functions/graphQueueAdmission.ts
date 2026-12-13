import { isObjectLike } from '@linnya/foundation';
import type { BetterSqliteMetadataRepository } from '../../infrastructure/sqlite/better-sqlite-metadata.repository';
import type { KnowledgeQueues } from '../../queue/orchestration/KnowledgeQueues';

export function readStringField(obj: unknown, key: string): string | null {
  if (!isObjectLike(obj)) return null;
  const value = obj[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/**
 * 判断某个知识库是否启用“图谱构建”（抽取 + 向量化）。
 *
 * 约定：
 * - 默认关闭：只有显式 true 才视为启用；
 * - 关闭后：不再对新文档入队抽取/索引；已存在图谱不受影响。
 */
export async function isGraphIndexingEnabledForKb(metadataRepo: BetterSqliteMetadataRepository, kbId: string): Promise<boolean> {
  const kb = await metadataRepo.getKnowledgeBaseById(kbId);
  // kb 不存在时，不触发图谱构建（避免误入队造成无谓资源消耗）
  if (!kb) return false;
  return kb.enableGraphIndexing === true;
}

export function hasGraphExtractionTaskForDoc(queueManager: KnowledgeQueues, kbId: string, docId: string): boolean {
  const tasks = queueManager.listGraphExtractionTasks();
  for (const t of tasks) {
    if (t.state !== 'pending' && t.state !== 'running') continue;
    const tKbId = readStringField(t.data, 'kbId');
    const tDocId = readStringField(t.data, 'docId');
    if (tKbId === kbId && tDocId === docId) return true;
  }
  return false;
}
