import { generateRefId, normalizeRef } from '../../utils/refIdGenerator';
import type { BlockRefSnapshot } from '../definitions/blockRefSnapshot';

/** 先完成全部 ref 计算和碰撞检查，成功后才能一次提交快照。 */
export async function createBlockRefSnapshot(
  documentId: string,
  blockIds: string[]
): Promise<BlockRefSnapshot> {
  const refToBlockId = new Map<string, string>();

  // 计算期间会让出执行权。短引用和最终保存的顺序必须来自同一份输入。
  const ids = [...blockIds];
  for (const blockId of ids) {
    const ref = await generateRefId(blockId);
    const normalized = normalizeRef(ref);

    const existed = refToBlockId.get(normalized);
    if (existed && existed !== blockId) {
      // 极低概率事件：同一文档内 ref 碰撞
      throw new Error(
        `[blockIndexSnapshotStore] ref 碰撞：${normalized} 同时对应多个 blockId（${existed}, ${blockId}）。请增大 ref 长度或联系开发者。`
      );
    }
    refToBlockId.set(normalized, blockId);
  }

  return {
    documentId,
    createdAt: Date.now(),
    blockIds: ids,
    refToBlockId,
  };
}
