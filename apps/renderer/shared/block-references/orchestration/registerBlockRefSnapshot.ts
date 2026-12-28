import { useBlockIndexSnapshotStore } from '../../stores/blockIndexSnapshotStore';
import { createBlockRefSnapshot } from '../functions/createBlockRefSnapshot';

// 只跟踪尚未交付的计算。大段粘贴后撤销时，较短的列表可能先算完。
const pending = new Map<string, ReturnType<typeof createBlockRefSnapshot>>();

export async function registerBlockRefSnapshot(
  documentId: string,
  blockIds: string[]
): Promise<void> {
  const store = useBlockIndexSnapshotStore();
  const current = store.get(documentId);
  // 展开修订也会发出 update。仅文字变化时，块身份与顺序不变，无需逐段重新计算引用。
  if (current && current.blockIds.length === blockIds.length
    && current.blockIds.every((id, index) => id === blockIds[index])) {
    pending.delete(documentId);
    store.setSnapshot({ ...current, createdAt: Date.now() });
    return;
  }

  const calculation = createBlockRefSnapshot(documentId, blockIds);
  pending.set(documentId, calculation);
  try {
    const snapshot = await calculation;
    if (pending.get(documentId) !== calculation) return;
    store.setSnapshot(snapshot);
  } finally {
    if (pending.get(documentId) === calculation) pending.delete(documentId);
  }
  console.log(
    `[blockIndexSnapshotStore] 注册 ref 快照: documentId=${documentId}, blocks=${blockIds.length}`
  );
}
